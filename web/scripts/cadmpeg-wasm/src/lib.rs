//! WebAssembly bridge from cadmpeg (github.com/cadmpeg/cadmpeg, Apache-2.0) to Rodeo.
//!
//! Two builds, one per Cargo feature, both `wasm32-unknown-unknown` with `wasm-bindgen`:
//! `xt` reads a bare Parasolid transmit stream and tessellates it (`xt_mesh`, `xt_last_report`);
//! `native` converts any file the cadmpeg CLI reads to STEP in memory (`to_step`). Lengths are in
//! millimetres, cadmpeg's canonical unit. Nothing here touches files, threads or clocks.

use std::fmt::Display;

use wasm_bindgen::prelude::*;

fn js_error(message: impl Display) -> JsError {
    JsError::new(&message.to_string())
}

#[cfg(feature = "xt")]
mod wire;

#[cfg(feature = "xt")]
mod xt {
    use std::cell::RefCell;
    use std::collections::{BTreeMap, HashMap};

    use cadmpeg_core::decode::{u64_from_index, DecodeArena, DecodeContext, DecodePolicy};
    use cadmpeg_core::dialect::{DialectLayers, DialectMatch};
    use cadmpeg_core::CodecError;
    use cadmpeg_ir::annotations::StreamHandle;
    use cadmpeg_ir::document::SourceMeta;
    use cadmpeg_ir::unknown::UnknownRecord;
    use cadmpeg_ir::{AnnotationBuilder, CadIr};
    use cadmpeg_parasolid::registry_ids::FORMAT;
    use cadmpeg_parasolid::xt::carrier::blend::state_blend_supports_in_rail_order;
    use cadmpeg_parasolid::xt::carrier::intersection::AbsentLimit;
    use cadmpeg_parasolid::xt::driver::{self, XtHost, XtHostHooks};
    use cadmpeg_parasolid::xt::emitted::project::site::complete_boundaries;
    use cadmpeg_parasolid::xt::emitted::project::EdgeAdmission;
    use cadmpeg_parasolid::xt::graph::ParsedStreams;
    use cadmpeg_parasolid::xt::identity::{
        ParasolidAnnotationProfile, ParasolidIdentityProfile, XtProfiles,
    };
    use cadmpeg_parasolid::xt::layout_profile::ParasolidFixedLayout;
    use cadmpeg_parasolid::xt::policy::{
        EmittedProjectionHost, IdentityCandidate, ParasolidProjectionPolicy, XtExactness, XtKeySources,
        XtProjectionSite,
    };
    use cadmpeg_parasolid::xt::topology::{DummyFinEnd, UnpairedFinLink};
    use cadmpeg_parasolid::xt::{XtKind, XtOrigin, XtStream};
    use cadmpeg_parasolid::Carrier;
    use cadmpeg_tessellate::{Options, Tessellator};
    use js_sys::Float64Array;
    use serde_json::json;
    use wasm_bindgen::prelude::*;

    use super::js_error;
    use super::wire::Wire;

    /// The most vertices one face's mesh takes. A face with a crease or a pole the angle limit can't meet is
    /// split down to the chord, slower the more vertices it has (one took 124 s to reach 200,000, and is as
    /// good at this many in 1.5 s); past it the mesh stays as fine as it got.
    const FACE_VERTICES: usize = 20_000;

    /// Reasons kept in the report; the rest are counted and omitted.
    const MAX_REASONS: usize = 200;

    thread_local! {
        static LAST_REPORT: RefCell<String> = const { RefCell::new(String::new()) };
    }

    /// Tessellates every face of one bare Parasolid stream (`PS` signature first).
    ///
    /// `chord_rel` is the largest chordal deviation as a fraction of the model's bounding-box
    /// diagonal; `angle_deg` is the largest normal angle, in degrees, between neighbouring
    /// vertices of one triangle. `max_triangles` caps the work: a face stops refining at
    /// `max(64, max_triangles / (2 * faces in its body))` vertices, and the call fails as soon as
    /// the running total passes `max_triangles`. Returns the corners of every triangle as flat x,
    /// y, z numbers, nine per triangle, in millimetres. Faces the tessellator refuses are skipped
    /// and listed in `xt_last_report`. Fails when the stream does not decode, no face tessellates,
    /// or the total passes `max_triangles`.
    ///
    /// `wire` is the wireframe the file keeps beside the stream, when it has one: polylines in the
    /// body's own unit, each a count and then that many x, y, z. With it, an edge whose curve cadmpeg
    /// leaves undecoded takes its polyline, and a face still refused, or meshed far off its edges, is filled from its boundary
    /// (`wire.rs`) and counted in the report's `patched` instead of its `refused`.
    #[wasm_bindgen]
    pub fn xt_mesh(
        bytes: &[u8],
        chord_rel: f64,
        angle_deg: f64,
        max_triangles: u32,
        wire: Option<Vec<f64>>,
    ) -> Result<Float64Array, JsError> {
        let mut report = Report::default();
        let wire = wire.unwrap_or_default();
        let outcome = mesh(bytes, chord_rel, angle_deg, max_triangles, &wire, &mut report);
        LAST_REPORT.with(|last| *last.borrow_mut() = report.to_json());
        let triangles = outcome.map_err(js_error)?;
        Ok(Float64Array::from(triangles.as_slice()))
    }

    /// The report of the previous `xt_mesh` call, as JSON:
    /// `{"faces", "tessellated", "patched", "refused", "triangles", "reasons"}`. `reasons` holds one
    /// `"face <id>: <reason>"` string per refused face, up to 200, then `"... N more"`.
    #[wasm_bindgen]
    pub fn xt_last_report() -> String {
        LAST_REPORT.with(|last| last.borrow().clone())
    }

    /// What the kernel asks of the file around a stream. There is none here: no attributes, no
    /// assembly, no source bytes kept. Where a stream leaves something out, it is read as cadmpeg's
    /// SolidWorks reader reads it.
    struct Bare {
        admitted: u64,
    }

    /// Charges the entities the completed boundary adds to the call's budget.
    struct Admission<'a, 'ctx>(&'a DecodeContext<'ctx>);

    impl EdgeAdmission for Admission<'_, '_> {
        fn admit_entity(&mut self) -> Result<(), CodecError> {
            self.0.charge_entities(1, "admit Parasolid boundary entity")?;
            Ok(())
        }
    }

    /// The kernel's own naming, except that a derived curve or trim takes its composite name, the only
    /// one it states.
    struct Naming<'p>(ParasolidProjectionPolicy<'p>);

    impl EmittedProjectionHost for Naming<'_> {
        fn profiles(&self) -> XtProfiles<'_> {
            self.0.profiles()
        }

        fn identity_key(&self, site: XtProjectionSite, candidate: &IdentityCandidate<'_>) -> XtKeySources {
            if candidate.composite.is_some() {
                return XtKeySources::Composite;
            }
            self.0.identity_key(site, candidate)
        }

        fn annotation_label(&self, site: XtProjectionSite) -> Option<&'static str> {
            self.0.annotation_label(site)
        }

        fn annotation_exactness(&self, site: XtProjectionSite) -> Option<XtExactness> {
            self.0.annotation_exactness(site)
        }

        fn annotation_fields(&self, site: XtProjectionSite) -> &'static [(&'static str, XtExactness)] {
            self.0.annotation_fields(site)
        }
    }

    impl XtHostHooks for Bare {
        fn completes_boundaries(&self) -> bool {
            true
        }

        fn chart_edge_tolerance(&self) -> bool {
            true
        }

        fn dummy_fin_end(&self) -> DummyFinEnd {
            DummyFinEnd::VertexFinRing
        }

        fn unpaired_fin_link(&self) -> UnpairedFinLink {
            UnpairedFinLink::BackwardRing
        }

        fn absent_limit(&self) -> AbsentLimit {
            AbsentLimit::ChartEnd
        }

        fn keeps_loops_before_chain_cut(&self) -> bool {
            true
        }

        // as the SolidWorks reader asks: faces no stored body reaches make a body of their own
        fn requires_stored_ownership(&self) -> bool {
            true
        }

        fn source_meta(&mut self, _parsed: &ParsedStreams<'_>) -> Result<SourceMeta, CodecError> {
            let kernel = cadmpeg_core::dialect_id!("parasolid:unknown");
            let layers = DialectLayers::of(DialectMatch::residual(kernel));
            Ok(SourceMeta::classified(layers, BTreeMap::new()))
        }

        fn admitted_entities(&mut self) -> (&mut u64, &'static str) {
            (&mut self.admitted, "admit Parasolid entities")
        }

        fn extract_native(
            &mut self,
            _ctx: &DecodeContext<'_>,
            _parsed: &mut ParsedStreams<'_>,
        ) -> Result<(), CodecError> {
            Ok(())
        }

        fn apply_body_selection(&mut self, _ir: &mut CadIr) -> Result<(), CodecError> {
            Ok(())
        }

        fn attach_native(
            &mut self,
            _ctx: &DecodeContext<'_>,
            _ir: &mut CadIr,
            _annotations: &mut AnnotationBuilder,
            _unknowns: &mut Vec<UnknownRecord>,
        ) -> Result<(), CodecError> {
            Ok(())
        }

        fn retain_stream_data(
            &mut self,
            _ctx: &DecodeContext<'_>,
            _stream_index: usize,
            _stream: &XtStream<'_>,
            _unknown: &mut UnknownRecord,
        ) -> Result<(), CodecError> {
            Ok(())
        }
    }

    /// The stream's model. This calls the kernel itself rather than cadmpeg's `.x_t` codec, which
    /// brings its writer and its file metadata along.
    fn transfer(bytes: &[u8]) -> Result<CadIr, String> {
        let arena = DecodeArena::new();
        let policy = DecodePolicy::desktop();
        let ctx = DecodeContext::for_loaded_input(&arena, &policy, u64_from_index(bytes.len()))
            .map_err(|error| format!("transfer: {error}"))?;
        let streams = [XtStream {
            bytes,
            origin: XtOrigin {
                carrier: Carrier::new("stream".to_owned()),
                offset: 0,
                compressed: false,
            },
            kind: XtKind::Plain,
            schema: None,
            mesh_file: None,
        }];
        let identity = ParasolidIdentityProfile::new(FORMAT);
        let mut hooks = Bare { admitted: 0 };
        let mut host = XtHost {
            profiles: XtProfiles::new(&identity, &ParasolidAnnotationProfile),
            stream_base: 0,
            container_stream: StreamHandle::new(cadmpeg_ir::stream_name!("parasolid:container")),
            codec_format: cadmpeg_ir::codec_id!("parasolid"),
            part_codec: FORMAT,
            profile: &ParasolidFixedLayout,
            hooks: &mut hooks,
        };
        let profiles = host.profiles;
        let mut decoded = driver::decode(&ctx, &streams, &mut host)
            .map_err(|failure| format!("transfer: {failure}"))?
            .map_err(|_| "the stream decodes to no faces".to_owned())?;
        // the seams, trims and edge ranges a stream leaves to its reader; without them the
        // tessellator refuses the face
        complete_boundaries(
            &ctx,
            None,
            &mut decoded,
            &Naming(ParasolidProjectionPolicy::new(profiles)),
            &cadmpeg_ir::stream_name!("parasolid:stream"),
            &mut Admission(&ctx),
        )
        .map_err(|failure| format!("transfer: {failure}"))?;
        state_blend_supports_in_rail_order(&ctx, &mut decoded.ir, &decoded.completed_rail_orders)
            .map_err(|limit| format!("transfer: {}", CodecError::from(limit)))?;
        Ok(decoded.ir)
    }

    #[derive(Default)]
    struct Report {
        faces: usize,
        tessellated: usize,
        patched: usize,
        refused: usize,
        triangles: usize,
        reasons: Vec<String>,
        omitted: usize,
        error: Option<String>,
    }

    impl Report {
        fn to_json(&self) -> String {
            let mut reasons = self.reasons.clone();
            if self.omitted > 0 {
                reasons.push(format!("... {} more", self.omitted));
            }
            let mut value = json!({
                "faces": self.faces,
                "tessellated": self.tessellated,
                "patched": self.patched,
                "refused": self.refused,
                "triangles": self.triangles,
                "reasons": reasons,
            });
            if let Some(error) = &self.error {
                value["error"] = json!(error);
            }
            value.to_string()
        }
    }

    fn mesh(
        bytes: &[u8],
        chord_rel: f64,
        angle_deg: f64,
        max_triangles: u32,
        wire: &[f64],
        report: &mut Report,
    ) -> Result<Vec<f64>, String> {
        let result = mesh_inner(bytes, chord_rel, angle_deg, max_triangles, wire, report);
        if let Err(error) = &result {
            report.error = Some(error.clone());
        }
        result
    }

    fn mesh_inner(
        bytes: &[u8],
        chord_rel: f64,
        angle_deg: f64,
        max_triangles: u32,
        wire: &[f64],
        report: &mut Report,
    ) -> Result<Vec<f64>, String> {
        if !(chord_rel.is_finite() && chord_rel > 0.0) {
            return Err("chord_rel must be a positive number".into());
        }
        if !(angle_deg.is_finite() && angle_deg > 0.0 && angle_deg < 180.0) {
            return Err("angle_deg must be between 0 and 180".into());
        }
        if max_triangles == 0 {
            return Err("max_triangles must be at least 1".into());
        }
        let max_triangles = max_triangles as usize;
        let mut ir = transfer(bytes)?;
        report.faces = ir.geometry.faces.len();
        if ir.geometry.faces.is_empty() {
            return Err("the stream decodes to no faces".into());
        }
        let diagonal = bounding_diagonal(&ir)
            .ok_or_else(|| "the model has no extent to measure the chord against".to_owned())?;
        let options = Options {
            chord: chord_rel * diagonal,
            angle: angle_deg.to_radians(),
            ..Options::default()
        };
        let wire = Wire::fit(wire, &ir);
        if let Some(wire) = &wire {
            wire.lend_curves(&mut ir);
        }
        let mut tessellator = Tessellator::new(&ir, options);
        let mut corners = Vec::new();
        for group in face_groups(&ir) {
            // Each face of a body with n faces may take 1/(2n) of the cap, so a body meshes to
            // about max_triangles at most, however many faces it has, and none more than FACE_VERTICES.
            tessellator.set_options(Options {
                max_vertices: (max_triangles / (2 * group.len())).clamp(64, FACE_VERTICES),
                ..options
            });
            for index in group {
                let face = &ir.geometry.faces[index];
                match tessellator.face(&face.id) {
                    Ok(mesh) => {
                        if let Some(wire) = &wire {
                            let points: Vec<[f64; 3]> = mesh.positions.iter().map(|p| [p.x, p.y, p.z]).collect();
                            if let Some(patch) = wire.instead(&ir, face, &points, options.chord / 2.0) {
                                report.patched += 1;
                                corners.extend(patch.into_iter().flatten().flatten());
                                continue;
                            }
                        }
                        report.tessellated += 1;
                        for triangle in &mesh.triangles {
                            for &corner in triangle {
                                let point = &mesh.positions[corner];
                                corners.extend_from_slice(&[point.x, point.y, point.z]);
                            }
                        }
                        if corners.len() / 9 > max_triangles {
                            report.triangles = corners.len() / 9;
                            return Err(format!("more than {max_triangles} triangles"));
                        }
                    }
                    Err(refusal) => {
                        if let Some(patch) = wire.as_ref().and_then(|wire| wire.patch(&ir, face, options.chord / 2.0)) {
                            report.patched += 1;
                            corners.extend(patch.into_iter().flatten().flatten());
                            continue;
                        }
                        report.refused += 1;
                        if report.reasons.len() < MAX_REASONS {
                            report
                                .reasons
                                .push(format!("face {}: {}", face.id, refusal.reason()));
                        } else {
                            report.omitted += 1;
                        }
                    }
                }
            }
        }
        report.triangles = corners.len() / 9;
        if corners.is_empty() {
            return Err(format!("no face of {} tessellated", report.faces));
        }
        Ok(corners)
    }

    /// Indices into `ir.geometry.faces`, one group per body in model order, each face once. Each face
    /// reaches its body through its shell and region; faces no body reaches form a last group. Empty
    /// groups are left out.
    fn face_groups(ir: &CadIr) -> Vec<Vec<usize>> {
        let shells: HashMap<_, _> = ir.geometry.shells.iter().map(|shell| (&shell.id, shell)).collect();
        let regions: HashMap<_, _> = ir.geometry.regions.iter().map(|region| (&region.id, region)).collect();
        let bodies: HashMap<_, _> = ir.geometry.bodies.iter().enumerate().map(|(index, body)| (&body.id, index)).collect();
        let mut groups: Vec<Vec<usize>> = vec![Vec::new(); ir.geometry.bodies.len()];
        let mut rest = Vec::new();
        for (index, face) in ir.geometry.faces.iter().enumerate() {
            let body = shells
                .get(&face.shell)
                .and_then(|shell| regions.get(&shell.region))
                .and_then(|region| bodies.get(&region.body));
            match body {
                Some(&body) => groups[body].push(index),
                None => rest.push(index),
            }
        }
        groups.retain(|group| !group.is_empty());
        if !rest.is_empty() {
            groups.push(rest);
        }
        groups
    }

    /// The diagonal of the box around every model point, or `None` when it has no extent.
    fn bounding_diagonal(ir: &CadIr) -> Option<f64> {
        let mut low = [f64::INFINITY; 3];
        let mut high = [f64::NEG_INFINITY; 3];
        for vertex_point in &ir.geometry.points {
            let position = vertex_point.position();
            let point = position.as_raw();
            for (axis, value) in [point.x, point.y, point.z].into_iter().enumerate() {
                low[axis] = low[axis].min(value);
                high[axis] = high[axis].max(value);
            }
        }
        let squares: f64 = (0..3).map(|axis| (high[axis] - low[axis]).powi(2)).sum();
        let diagonal = squares.sqrt();
        (diagonal.is_finite() && diagonal > 0.0).then_some(diagonal)
    }
}

#[cfg(feature = "native")]
mod native {
    use std::io::Cursor;

    use cadmpeg_container::compound::read_detection_prefix;
    use cadmpeg_core::decode::{
        u64_from_index, DecodeArena, DecodeContext, DecodePolicy, NativeDemand, View,
    };
    use cadmpeg_ir::codec::write::{target::TargetRequest, EncodeInput};
    use cadmpeg_ir::codec::ContentDigest;
    use cadmpeg_ir::report::strictness::Strictness;
    use cadmpeg_ir::report::Severity;
    use cadmpeg_ir::Codec;
    use cadmpeg_measure::WorkProfile;
    use cadmpeg_registry::{
        build_encoder, check_with_context, headline_level, Format, GeometryFindings, InputCatalog,
        ResolvedSource, DETECTION_PREFIX_LEN,
    };
    use serde_json::json;
    use wasm_bindgen::prelude::*;

    use super::js_error;

    /// A converted document: the STEP bytes and what the conversion reported.
    #[wasm_bindgen]
    pub struct Converted {
        step: Vec<u8>,
        format: String,
        level: u8,
        warnings: String,
    }

    #[wasm_bindgen]
    impl Converted {
        /// The STEP file, as written.
        #[wasm_bindgen(getter)]
        pub fn step(&self) -> Vec<u8> {
            self.step.clone()
        }

        /// cadmpeg's id of the format that was read, such as `sldprt`.
        #[wasm_bindgen(getter)]
        pub fn format(&self) -> String {
            self.format.clone()
        }

        /// The headline read level of the format in cadmpeg's support ladder (`L<level>`), or 0.
        #[wasm_bindgen(getter)]
        pub fn level(&self) -> u8 {
            self.level
        }

        /// A JSON array of strings: decode losses (`decode: ...`), check findings of warning
        /// severity or more (`check: ...`), error findings carried into the output, and export
        /// losses (`export: ...`).
        #[wasm_bindgen(getter)]
        pub fn warnings(&self) -> String {
            self.warnings.clone()
        }
    }

    /// Converts a CAD file to STEP in memory, as `cadmpeg convert <file> -f step --allow-errors`
    /// does: the format is detected from the bytes, the decode runs at the depth STEP needs, the
    /// check runs, and the file is written whatever the check finds. `file_name` appears only in
    /// error messages, since detection reads the bytes and never the name.
    #[wasm_bindgen]
    pub fn to_step(bytes: &[u8], file_name: &str) -> Result<Converted, JsError> {
        convert(bytes, file_name).map_err(js_error)
    }

    fn convert(bytes: &[u8], file_name: &str) -> Result<Converted, String> {
        let inputs = InputCatalog::with_builtins();
        let encoder = build_encoder(Format::Step);
        let policy = DecodePolicy::desktop();
        // As the CLI's convert asks: what STEP needs, and no other format's own records.
        let demand = encoder
            .demand()
            .with_native(NativeDemand::Format(encoder.id().static_codec_id()));

        let arena = DecodeArena::new();
        let ctx = DecodeContext::new(&arena, &policy, demand);
        let mut source = Cursor::new(bytes);
        let mut prefix = read_detection_prefix(&ctx, &mut source, DETECTION_PREFIX_LEN)
            .map_err(|error| format!("{file_name}: {error}"))?;
        let codec: &dyn Codec = match inputs
            .resolve_seekable_source(&ctx, View::over_retained(&prefix), &mut source, None)
            .map_err(|error| format!("{file_name}: {error}"))?
        {
            ResolvedSource::Native { codec, .. } => codec,
            ResolvedSource::Cadir => {
                return Err(format!("{file_name} is CADIR JSON, not a native CAD file"))
            }
            ResolvedSource::Unrecognized => {
                return Err(format!("unrecognized CAD format for {file_name}"))
            }
        };
        let format = codec.id();
        ctx.complete_input(&mut source, &mut prefix)
            .map_err(|error| format!("{file_name}: {error}"))?;
        // The CLI's decode strictness with no --reject flags: nothing pinned, no floor, no codes.
        let decode_strictness = Strictness {
            pinned: false,
            floor: None,
            codes: std::collections::BTreeSet::new(),
        };
        let decoded =
            codec.decode_with_context(&ctx, View::over_retained(&prefix), &decode_strictness, ContentDigest::Omit);
        ctx.finish_session()
            .map_err(|error| format!("{file_name}: {error}"))?;
        let input_bytes = u64_from_index(prefix.len());
        let result = decoded.map_err(|failure| format!("{file_name}: {failure}"))?;
        let (ir, decode_report, fidelity) = result.into_parts();

        let check_arena = DecodeArena::new();
        let check_ctx = DecodeContext::for_loaded_input(&check_arena, &policy, input_bytes)
            .map_err(|error| format!("{file_name}: {error}"))?;
        let validation = check_with_context(
            &check_ctx,
            &inputs,
            &ir,
            Some(&fidelity),
            WorkProfile::Desktop,
            GeometryFindings::Declared,
        )
        .map_err(|error| format!("{file_name}: {error}"))?;
        check_ctx
            .finish_session()
            .map_err(|error| format!("{file_name}: {error}"))?;

        // The CLI's write strictness with no --reject flags: nothing pinned, no floor, no codes.
        let write_strictness = Strictness {
            pinned: false,
            floor: None,
            codes: std::collections::BTreeSet::new(),
        };
        let input = EncodeInput::new(&ir, Some(&fidelity))
            .with_target(TargetRequest::Inherit)
            .with_strictness(&write_strictness)
            .with_validation(&validation);
        let plan = encoder
            .plan(input)
            .map_err(|error| format!("{file_name}: {error}"))?;
        let carried = plan.carried_errors(&ir, &validation).len();
        let mut step = Vec::new();
        let export = plan
            .write_to(&mut step)
            .map_err(|error| format!("{file_name}: {error}"))?;

        let mut warnings: Vec<String> = decode_report
            .losses
            .iter()
            .map(|loss| format!("decode: {}", loss.message))
            .collect();
        warnings.extend(
            validation
                .findings
                .iter()
                .filter(|finding| finding.severity >= Severity::Warning)
                .map(|finding| format!("check: {}", finding.message)),
        );
        if carried > 0 {
            warnings.push(format!(
                "check: {carried} error finding(s) carried into the {} output",
                encoder.id()
            ));
        }
        warnings.extend(
            export
                .losses
                .iter()
                .map(|loss| format!("export: {}", loss.message)),
        );
        let level = headline_level(format.as_str())
            .ok()
            .flatten()
            .unwrap_or(0);
        Ok(Converted {
            step,
            format: format.as_str().to_owned(),
            level,
            warnings: json!(warnings).to_string(),
        })
    }
}
