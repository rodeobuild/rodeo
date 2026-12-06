# Format backlog

Programs and formats with no ledger page yet, from the open-source survey of CAD, BIM and 3D programs (2026-12-05). When you start on one, make its page from [_template.md](_template.md) and take its row out of this list. A program whose formats all have pages isn't listed.

136 programs and standards.

## Architecture and BIM

| Program or standard | Formats with no page | Built as | Spec | Versions known |
|---|---|---|---|--:|
| ACCA Edificius | .edf | not known | closed | 1 |
| Advance Steel | .mdf | DWG | closed | 2 |
| Allplan | .npl | not known | closed | 1 |
| Archicad | .bimx .lcf .mod .pmk | custom binary, probably the same container as . | closed | 2 |
| BCF (BIM Collaboration Format) | .bcf .bcfzip | zip | published | 2 |
| IDS (Information Delivery Specification) | .ids | XML | published | 1 |
| iTwin iModel (.bim) | .bim | SQLite | partial | 2 |
| Solibri | .smc .smct | proprietary | closed | 1 |
| Sweet Home 3D | .sh3d .sh3f .sh3p .sh3t | JAR, ZIP archive | closed, partial, published | 7 |

## Mechanical CAD

| Program or standard | Formats with no page | Built as | Spec | Versions known |
|---|---|---|---|--:|
| Alibre Design | .ad_asm .ad_prt .ad_smp | CFB, Microsoft Compound File Binary | closed, partial | 3 |
| Autodesk Alias | .wire | proprietary compressed binary | closed | 1 |
| Autodesk Inventor | .iam .idw .ipn | OLE2/CFB, OLE2/CFB with RSeStorage | closed, partial | 3 |
| IronCAD | .ics | Microsoft Compound File Binary | partial | 1 |
| KeyCreator (CADKEY) | .ckd | compound document | closed | 1 |
| Onshape | .onshape | ZIP | partial | 1 |
| SolidWorks | .easm .edrw .eprt .sldasm .slddrw | ZIP, same as .sldprt | closed, partial | 3 |
| SpaceClaim (Ansys Discovery) | .scdoc .scdocx | ZIP | closed | 1 |

## Kernels and neutral formats

| Program or standard | Formats with no page | Built as | Spec | Versions known |
|---|---|---|---|--:|
| CadQuery | .vtk | per exporter |  | 1 |
| Mayo | .brep | per format |  | 1 |
| OpenCASCADE (OCCT) | .brep .vtk | per format |  | 1 |
| pythonocc | .brep | per OCCT module |  | 1 |
| STEP (ISO 10303) | .stpx .stpz | ISO 10303-21 clear-text, XML | closed | 5 |
| VDA-FS | .vda | text | closed | 2 |

## 2D CAD

| Program or standard | Formats with no page | Built as | Spec | Versions known |
|---|---|---|---|--:|
| Ashlar-Vellum / Graphite | .c6 .vc6 | custom binary | closed | 2 |
| AutoCAD | .ctb .dws .dwt .lin .pat .pc3 .stb | DWG, custom binary, plain-text header then zlib-comp | closed | 6 |
| AutoSketch | .cad .skd .skf | custom binary | closed | 3 |
| CGM (Computer Graphics Metafile) | .cgm | binary | closed | 3 |
| DesignCAD | .dc .dcw .dw2 | text or custom, unknown | closed | 2 |
| Generic CADD | .gcd .gxd | custom binary | closed | 2 |
| LibreCAD | .cxf .lff | text | published | 2 |
| TurboCAD | .tct .tcw | custom binary | closed | 2 |

## SketchUp, Rhino and modelling

| Program or standard | Formats with no page | Built as | Spec | Versions known |
|---|---|---|---|--:|
| Autodesk FormIt | .axm | unknown | closed | 1 |
| form·Z | .fmz | unknown | closed | 1 |
| MoI 3D | .moi3d | unknown | closed | 1 |
| Plasticity | .plasticity | unknown | closed | 1 |
| Rhino | .wrm | sequential binary | closed | 1 |
| Shapr3D | .shapr | unknown | closed | 1 |

## 3D content tools

| Program or standard | Formats with no page | Built as | Spec | Versions known |
|---|---|---|---|--:|
| Adobe Substance | .sbs .sbsar .spp | HDF5, archive, archive with XML inside | closed | 4 |
| Alembic | .abc | Ogawa | published | 2 |
| Bryce | .br7 | proprietary binary | closed | 1 |
| Cheetah3D | .jas | Apple binary property list | partial | 1 |
| Daz Studio | .dbz .dsf .duf | DSON, binary | closed, partial | 3 |
| Houdini | .bgeo .bgeo.sc .geo .hda .hdalc .hip .hiplc .hipnc .otl | binary JSON with 'Bgeo' magic, binary archive of sections, old portable CPIO archive of tex | closed, partial, published | 5 |
| LightWave 3D | .lwo .lws | IFF, text | published | 4 |
| MagicaVoxel | .vox | RIFF-style chunks | published | 2 |
| Marvelous Designer / CLO | .avt .zfab .zpac .zprj | bundle holding AVT, closed binary | closed | 4 |
| Modo | .lxe .lxl .lxo .lxp | IFF-style chunked | partial | 2 |
| Mudbox | .mud | proprietary | closed | 1 |
| Nomad Sculpt | .nomad | proprietary | closed | 1 |
| Poser | .cr2 .pp2 .pz3 | not confirmed, text | closed, partial | 3 |
| Silo | .sia .sib | binary, text | closed | 2 |
| Softimage | .dsc .emdl .hrc .scn .xsi | binary, text | closed, published | 5 |
| trueSpace | .cob .scn | chunk-based | published | 2 |
| Vue (E-on Vue) | .vue | proprietary | closed | 1 |
| Wings 3D | .wings | not read in this pass | closed | 1 |
| ZBrush | .zpr .ztl | custom binary | closed | 2 |

## Visualisation and game engines

| Program or standard | Formats with no page | Built as | Spec | Versions known |
|---|---|---|---|--:|
| Arnold | .ass | text | closed | 1 |
| Godot Engine | .res .scn .tres .tscn | binary, text | published | 3 |
| KeyShot | .bip .ksp | binary | closed | 1 |
| Lumion | .ls10 | tagged binary | partial | 2 |
| MaterialX | .mtlx .mtlx.zip | XML | published | 1 |
| NVIDIA MDL | .mdl | text | published | 1 |
| Octane Render | .orbx | zip | closed | 1 |
| Redshift | .rs | binary | closed | 1 |
| Twinmotion | .tm | custom binary | closed | 1 |
| Unity | .asset .assetbundle .bundle .controller .meta .prefab .unity .unity3d .unitypackage | UnityFS archive, gzip-compressed tar with per-ass, text | closed | 4 |
| Unreal Datasmith | .udatasmith .udsmesh | text | closed | 1 |
| Unreal Engine | .pak .uasset .ubulk .ucas .uexp .umap .uptnl .usmap .utoc | binary, custom binary, custom binary archive with foote | closed | 6 |
| V-Ray (Chaos) | .vrmesh .vrscene | binary, text | closed | 2 |
| X-Rite AxF | .axf | binary | closed | 1 |

## Stage, lighting and interiors

| Program or standard | Formats with no page | Built as | Spec | Versions known |
|---|---|---|---|--:|
| 20-20 Design | .kit | not documented | closed |  |
| AGi32 | .agi .rsf | not documented | closed | 2 |
| Avolites Titan | .d4 | not documented | closed | 1 |
| Capture | .c2p | not documented | closed | 1 |
| ChamSys MagicQ | .sbk .shw .xhw | not documented | closed | 1 |
| DIALux 4 | .dlx .stf | .dlx not documented | closed | 1 |
| DIALux evo | .evo .stf | .evo not documented | closed | 1 |
| ETC Augment3d | .esf3d | ESF3D | closed | 1 |
| ETC Eos | .esf .esf3d | ESF3D described as a compressed  | closed | 3 |
| EULUMDAT (LDT) | .ldt | text | partial | 1 |
| Floorplanner (FML) | .fml | not documented | closed |  |
| GLDF (Global Lighting Data Format) | .gldf .l3d | not checked, zip | published | 1 |
| grandMA3 | .show | not documented | closed | 1 |
| IES LM-63 (photometry) | .ies | text | published | 6 |
| Lightwright | .lw5 .lw6 | custom binary | closed | 2 |
| Live Home 3D | .lh3d | not documented | closed |  |
| pCon.planner / OFML | .obk .ofml .pec | not documented publicly, text | closed, published | 2 |
| QLC+ | .qxf .qxw | text | published | 1 |
| Relux | .rdf .rlx | not documented | closed |  |
| Vectorworks Vision | .esc .v3s .vsn | not documented | closed | 2 |
| WYSIWYG | .wyg | not documented | closed | 1 |

## Survey, GIS, civil and plant

| Program or standard | Formats with no page | Built as | Spec | Versions known |
|---|---|---|---|--:|
| 12d Solution | .12da | closed | closed |  |
| 3D Tiles and I3S | .b3dm .cmpt .i3dm .pnts .slpk | tileset JSON plus binary tile fi | published | 2 |
| Agisoft Metashape | .psx .psz | .psx is XML | partial | 1 |
| Autodesk Fabrication (ESTmep, CADmep) | .cxm .itm .maj | closed binary | closed |  |
| Autodesk InfraWorks | .sqlite | SQLite | closed |  |
| Autodesk Plant 3D | .dcf | closed | closed |  |
| Autodesk ReCap | .rcp .rcs | custom binary | closed | 1 |
| AVEVA PDMS / E3D / Review | .att .rev .rvm | custom binary | closed | 2 |
| Bentley OpenRoads / InRoads | .alg .dtm .tin | closed | closed |  |
| Bentley Pointools | .pod | closed binary | closed |  |
| CADWorx | .dcf | DWG | closed |  |
| Carlson | .crd | closed | closed |  |
| CityJSON | .city.json | JSON | published | 2 |
| DDS-CAD | .dds | closed | closed |  |
| EnergyPlus (IDF and epJSON) | .epjson .idf | text | published | 2 |
| eQUEST | .bdl .inp .pd2 | text | partial |  |
| Esri File Geodatabase (.gdb) and ArcGIS packages | .aprx .gdb .lpk .mpk | .lpk/.mpk are zip packages, folder of .gdbtable and .gdbtabl | closed | 1 |
| FARO SCENE | .fls .fws .lsproj | closed binary | closed | 1 |
| GeoPackage | .gpkg | SQLite | published | 1 |
| IES VE (Integrated Environmental Solutions Virtual Environment) | .ve | closed | closed |  |
| Intergraph / Hexagon SmartPlant Review | .dri .vue | closed binary | closed |  |
| Leica Cyclone | .lgs .ptg .pts .ptx | .ptx and .pts are text | partial | 1 |
| OpenStudio | .osm .osw | text | published | 1 |
| PCD (Point Cloud Library) | .pcd | text header then ASCII or binary | published | 1 |
| Pix4D (Pix4Dmapper / Pix4Dcloud) | .p4d | closed | closed |  |
| Potree | .bin .potree | folder of binary octree and JSON | partial | 2 |
| RealityCapture | .dat .rcalign .rcm .rcproj | project file plus companion .dat | closed |  |
| Trimble Business Center | .tbc .tbp | closed | closed |  |
| Trimble RealWorks / Trimble Access | .rwcx .rwp .sdb .tzf | TZF | closed | 1 |

## Legacy programs

| Program or standard | Formats with no page | Built as | Spec | Versions known |
|---|---|---|---|--:|
| Alias PowerAnimator (wire) | .wire | custom binary | closed | 2 |
| Ashlar Vellum and Graphite | .vc6 .vlm | custom binary | closed | 2 |
| AutoSketch | .skd .skf .skt | custom binary | closed | 3 |
| Bryce | .br .br5 .br7 | unknown | closed | 1 |
| Canvas | .cnv .cvs | custom binary | closed | 1 |
| DataCAD | .aec .arf .dbk .dc3 .dc5 | custom binary | closed | 2 |
| DesignCAD | .dc .dc2 .dc3 .dw2 | custom binary | closed | 1 |
| Electric Image Animation System | .fact | IFF | partial | 1 |
| form-Z | .fmz | unknown | closed | 1 |
| Generic CADD (General CADD Pro) | .gcd .gxd | unknown | closed | 2 |
| Imagine (Impulse) | .iob | IFF | closed | 1 |
| Lightscape | .lp .ls | unknown | closed | 1 |
| PowerCADD | .pc6 .pc7 | custom binary | closed | 2 |
| Ray Dream Studio and Infini-D | .id4 .inf .rds | custom binary | partial | 2 |
| Softimage 3D | .ani .cam .dsc .hrc | custom binary | closed | 3 |
| TurboCAD | .tct .tcw | OLE2 | closed | 1 |

## Formats seen only in libraries' lists

Read by the open-source libraries in the survey but not owned by a program above: .ac .avs .bdf .binvox .bsp .btl .bvh .cgns .chg .ctm .dicom .drc .dxb .e .egg .ensight .exo .g .gcode .gdal .gts .h5 .idtf .ifcx .iv .ive .lft .lw .md2 .mdd .mdpa .med .mesh .msh .nastran .nff .nvm .off .osg .osgb .osgt .p3d .pdb .pic .pvd .raw .rdb .smf .splat .su2 .tec .ugrid .urdf .vdb .vmi .vrml .vti .vtm .vtp .vtr .vts .vtu .vxm .vxz .x .xaml .xdmf .xyz .xyzn .xyzrgb
