// Checks the cadmpeg WebAssembly bridge in Node: the Parasolid mesher (vendor/cadmpeg-xt) on bare
// transmit streams, and each format's STEP converter (vendor/cadmpeg/shared, or
// vendor/cadmpeg/<format>) on that format's corpus files. The same bare streams, given a transmit
// file's header or put in a Plasticity file, are read as files of those formats too.
//
//   node web/scripts/cadmpeg-wasm.test.mjs
//
// Run cadmpeg-wasm.sh first. CADMPEG_XT_FIXTURES names the directory of bare .ps streams and
// CADMPEG_CORPUS cadmpeg's corpus directory; each defaults to a scratch folder under the home folder, and a missing
// directory skips its half of the checks.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const vendor = join(here, '..', 'vendor');
const fixtures = process.env.CADMPEG_XT_FIXTURES ?? join(homedir(), 'Desktop', 'openvwx-scratch', 'cadmpeg', 'xt-fixtures');
const corpus = process.env.CADMPEG_CORPUS ?? join(homedir(), 'Desktop', 'openvwx-scratch', 'cadmpeg', 'work21', 'src', 'corpus');

const XT_CHORD_REL = 0.002;
const XT_ANGLE_DEG = 15;
const XT_MAX_TRIANGLES = 10_000_000;

// Streams whose tessellation is known, by file name prefix, from the build that wrote these tests.
const KNOWN_XT = [['nist_ctc_03_asme1_nx1980_rc-000b1e44', { faces: 139, triangles: 3912 }]];

// The formats read by the shared module; the others have a module each.
const SHARED = ['fcstd', 'nx', 'xt', 'shapr3d', 'plasticity'];
const moduleOf = (format) => (SHARED.includes(format) ? 'shared' : format);

// The corpus files each format's module converts, relative to the corpus directory. A module
// refuses a file of a format it doesn't read.
const NATIVE = {
  sldprt: [
    'nist-pmi/sldprt/nist_ftc_06_asme1_rd_sw1802.SLDPRT',
    'nist-pmi/sldprt/nist_ftc_08_asme1_rc_sw1802.SLDPRT',
  ],
  inventor: ['nist-pmi/inventor/INV_nist_ctc_01_asme1_2021.ipt'],
  fcstd: [
    'freecad_fcstd/fixtures/geometry_topology.FCStd',
    'freecad_fcstd/fixtures/core_operations.FCStd',
    'freecad_fcstd/fixtures/binary_exact_shape.FCStd',
    'freecad_fcstd/fixtures/sketch_conics.FCStd',
  ],
  f3d: ['f3d/1WireRGBWController.f3d'],
  nx: [
    'nist-pmi/nx/nist_ctc_03_asme1_nx1980_rc.prt',
    'nist-pmi/nx/NIST mtc crada assembly.prt',
  ],
  creo: ['nist-pmi/creo/nist_ctc_01_asme1_rd_cr10030.prt.5'],
  // no public Solid Edge or Creo View file was found in the corpus or on GitHub (see the ledger pages)
  solidedge: [],
  catia: ['nist-pmi/catia/nist_ftc_07_asme1_rd_ct5290_ra.CATPart'],
  alibre: [
    'alibre/box.AD_PRT',
    'alibre/cylinder_fillet.AD_PRT',
    'alibre/loft.AD_PRT',
    'alibre/smp_box.AD_SMP',
    'alibre/asm_two.AD_ASM',
  ],
  ironcad: [
    'ironcad/Block_Parasolid_100x50x20.ics',
    'ironcad/Block_ACIS_100x50x20.ics',
    'ironcad/Assembly_nested.ics',
  ],
  // the eDrawings package is read from cadmpeg's synthetic fixture (no public eDrawings package found)
  edrawings: [],
  pvz: [],
};

let failures = 0;
function check(condition, message) {
  if (!condition) {
    failures += 1;
    console.log(`  FAIL: ${message}`);
  }
}

async function load(name, stem) {
  const module = await import(pathToFileURL(join(vendor, name, `${stem}.js`)).href);
  module.initSync({ module: readFileSync(join(vendor, name, `${stem}_bg.wasm`)) });
  return module;
}

function pad(text, width) {
  const value = String(text);
  return value.length >= width ? value : value + ' '.repeat(width - value.length);
}

function table(headers, rows) {
  const widths = headers.map((header, column) =>
    Math.max(header.length, ...rows.map((row) => String(row[column]).length)));
  const line = (cells) => cells.map((cell, column) => pad(cell, widths[column])).join('  ');
  console.log(line(headers));
  console.log(widths.map((width) => '-'.repeat(width)).join('  '));
  for (const row of rows) console.log(line(row));
}

async function testXt() {
  console.log('\nxt: Parasolid B-rep of bare streams, tessellated (cadmpeg-xt)');
  if (!existsSync(fixtures)) {
    console.log(`  skipped: no fixtures at ${fixtures}`);
    return;
  }
  const xt = await load('cadmpeg-xt', 'cadmpeg_xt');
  const streams = readdirSync(fixtures).filter((name) => name.endsWith('.ps')).sort();
  check(streams.length > 0, 'the fixtures directory holds .ps streams');
  const rows = [];
  let meshed = 0;
  for (const name of streams) {
    const bytes = readFileSync(join(fixtures, name));
    const started = performance.now();
    let mesh;
    try {
      mesh = xt.xt_mesh(bytes, XT_CHORD_REL, XT_ANGLE_DEG, XT_MAX_TRIANGLES);
    } catch (error) {
      const ms = (performance.now() - started).toFixed(1);
      const report = JSON.parse(xt.xt_last_report());
      check(typeof report.error === 'string', `${name}: a refusal is reported`);
      console.log(`  ${name}: refused (${report.error})`);
      rows.push([name, bytes.length, 'refused', report.faces, '-', '-', '-', ms, report.error]);
      continue;
    }
    const ms = (performance.now() - started).toFixed(1);
    const report = JSON.parse(xt.xt_last_report());
    const triangles = mesh.length / 9;
    meshed += 1;
    check(Number.isInteger(triangles) && triangles > 0, `${name}: triangles in whole multiples of 9`);
    check(mesh.every(Number.isFinite), `${name}: every coordinate is finite`);
    check(report.triangles === triangles, `${name}: report counts the triangles returned`);
    check(report.patched === 0 && report.refused === report.faces - report.tessellated, `${name}: refused faces are counted, and none is patched without a wireframe`);
    const known = KNOWN_XT.find(([prefix]) => name.startsWith(prefix));
    if (known) {
      check(report.faces === known[1].faces, `${name}: ${known[1].faces} faces`);
      check(triangles === known[1].triangles, `${name}: ${known[1].triangles} triangles`);
    }
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    for (let index = 0; index < mesh.length; index += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        low[axis] = Math.min(low[axis], mesh[index + axis]);
        high[axis] = Math.max(high[axis], mesh[index + axis]);
      }
    }
    const extent = high.map((value, axis) => (value - low[axis]).toFixed(3)).join(' x ');
    rows.push([name, bytes.length, 'meshed', report.faces, report.tessellated, report.refused, triangles, ms, extent]);
    console.log(`  ${name}: report ${JSON.stringify(report)}`);
  }
  check(meshed > 0, 'at least one stream meshes');
  table(['stream', 'bytes', 'status', 'faces', 'tessellated', 'refused', 'triangles', 'ms', 'extent mm or error'], rows);

  // A byte string with no Parasolid header and a chord that is not a length are both refused, and
  // the report of the failed call says so.
  let threw = false;
  try {
    xt.xt_mesh(new Uint8Array([1, 2, 3, 4]), XT_CHORD_REL, XT_ANGLE_DEG, XT_MAX_TRIANGLES);
  } catch {
    threw = true;
  }
  check(threw, 'a non-Parasolid byte string is refused');
  check(JSON.parse(xt.xt_last_report()).error !== undefined, 'the refusal is in the report');
  threw = false;
  const firstMeshed = streams.find((name) => name.startsWith(KNOWN_XT[0][0]));
  const firstBytes = readFileSync(join(fixtures, firstMeshed));
  try {
    xt.xt_mesh(firstBytes, 0, XT_ANGLE_DEG, XT_MAX_TRIANGLES);
  } catch {
    threw = true;
  }
  check(threw, 'a zero chord is refused');

  // A cap below the stream's triangle count stops the call with the planner's error, and the
  // report counts the triangles reached before it stopped. A zero cap is refused.
  const CAP = 1000;
  threw = false;
  try {
    xt.xt_mesh(firstBytes, XT_CHORD_REL, XT_ANGLE_DEG, CAP);
  } catch {
    threw = true;
  }
  const capped = JSON.parse(xt.xt_last_report());
  check(threw, `a cap of ${CAP} triangles stops a ${KNOWN_XT[0][1].triangles}-triangle stream`);
  check(capped.error === `more than ${CAP} triangles`, `the cap error is "more than ${CAP} triangles"`);
  check(capped.triangles > CAP, 'the report counts the triangles reached when the cap stopped the call');
  console.log(`  capped at ${CAP}: ${JSON.stringify(capped)}`);
  threw = false;
  try {
    xt.xt_mesh(firstBytes, XT_CHORD_REL, XT_ANGLE_DEG, 0);
  } catch {
    threw = true;
  }
  check(threw, 'a zero triangle cap is refused');
}

async function testNative(format) {
  console.log(`\n${format}: corpus files to STEP in memory (cadmpeg/${moduleOf(format)})`);
  if (!existsSync(corpus)) {
    console.log(`  skipped: no corpus at ${corpus}`);
    return;
  }
  if (NATIVE[format].length === 0) {
    console.log('  skipped: no public file in the corpus for this format');
    return;
  }
  const native = await load(`cadmpeg/${moduleOf(format)}`, 'cadmpeg');
  const rows = [];
  for (const relative of NATIVE[format]) {
    const path = join(corpus, relative);
    if (!existsSync(path)) {
      check(false, `${relative} is in the corpus`);
      continue;
    }
    const name = relative.split('/').pop();
    const bytes = readFileSync(path);
    const started = performance.now();
    let converted;
    try {
      converted = native.to_step(bytes, name);
    } catch (error) {
      check(false, `${name}: to_step failed: ${error}`);
      rows.push([name, '-', '-', '-', '-', '-', '-']);
      continue;
    }
    const ms = (performance.now() - started).toFixed(1);
    const step = converted.step;
    const header = Buffer.from(step.subarray(0, 13)).toString('latin1');
    check(header === 'ISO-10303-21;', `${name}: the STEP output starts with ISO-10303-21;`);
    const warnings = JSON.parse(converted.warnings);
    check(Array.isArray(warnings), `${name}: warnings is a JSON array`);
    check(converted.format === format, `${name}: the module reads ${format}, found ${converted.format}`);
    rows.push([name, converted.format, `L${converted.level}`, step.length, ms, warnings.length, header]);
    converted.free();
  }
  table(['file', 'format', 'level', 'STEP bytes', 'ms', 'warnings', 'header'], rows);

  // Unrecognized bytes are refused, and so is a file of a format another module reads: the next
  // one with a file in the corpus.
  const names = Object.keys(NATIVE).filter((name) => NATIVE[name].length > 0);
  const after = [...names.slice(names.indexOf(format) + 1), ...names.slice(0, names.indexOf(format))];
  const other = after.find((name) => moduleOf(name) !== moduleOf(format));
  const foreign = other ? NATIVE[other][0] : undefined;
  const foreignPath = foreign ? join(corpus, foreign) : undefined;
  const tries = [
    ['an unrecognized byte string', new Uint8Array([0x50, 0x4b, 0x00, 0x00, 0x01]), 'junk.bin'],
  ];
  if (foreignPath && existsSync(foreignPath)) {
    tries.push([`a ${other} file`, readFileSync(foreignPath), foreign.split('/').pop()]);
  }
  for (const [label, bytes, fileName] of tries) {
    let threw = false;
    try {
      native.to_step(bytes, fileName);
    } catch {
      threw = true;
    }
    check(threw, `${format}: ${label} is refused`);
  }
}

/** A bare binary stream as a .x_b file: Parasolid's transmit header, then the stream. */
function transmitFile(stream) {
  const schema = /SCH_[A-Z0-9_]+/.exec(stream.subarray(0, 400).toString('latin1'))?.[0] ?? '';
  const header = [
    '**ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz**************************',
    '**PARASOLID !"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~0123456789**************************',
    '**PART1;', 'MC=unknown;', 'APPL=unknown;', 'FORMAT=binary;', 'GUISE=transmit;', 'KEY=unknown;', 'FILE=unknown;', 'DATE=unknown;',
    '**PART2;', `SCH=${schema};`, 'USFLD_SIZE=0;', '**PART3;',
    '**END_OF_HEADER*****************************************************************', '',
  ].join('\n');
  return Buffer.concat([Buffer.from(header, 'latin1'), stream]);
}

/** A Plasticity file holding one bare stream as its body, in the given unit. */
function plasticityFile(stream, unit) {
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.1', generator: 'check' }, units: { length: unit, angle: 'degree' },
    nodes: [{ item: 0, name: 'Part', hidden: false, material: 0 }], items: [{ bufferView: 0, lods: [] }],
    meshes: [], groups: [], empties: [], images: [], objects: [], constructionPlanes: [], viewports: [],
    materials: [{ id: 1, name: 'Red', type: 'physical', pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1 } }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: stream.length }],
  }));
  const chunk = (tag, bytes) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(bytes.length, 0);
    head.write(tag, 4, 'latin1');
    return Buffer.concat([head, bytes]);
  };
  const rest = Buffer.concat([chunk('JSON', json), chunk('BIN\0', stream)]);
  const head = Buffer.alloc(18);
  head.write('plasticity', 0, 'latin1');
  head.writeUInt32LE(1, 10);
  head.writeUInt32LE(18 + rest.length, 14);
  return Buffer.concat([head, rest]);
}

async function testParasolidFiles() {
  console.log('\nxt and plasticity: a known body as a file of each (cadmpeg/shared)');
  if (!existsSync(fixtures)) {
    console.log(`  skipped: no fixtures at ${fixtures}`);
    return;
  }
  const native = await load('cadmpeg/shared', 'cadmpeg');
  const [prefix, known] = KNOWN_XT[0];
  const stream = readFileSync(join(fixtures, readdirSync(fixtures).find((name) => name.startsWith(prefix))));
  const files = [
    ['known.x_b', 'xt', transmitFile(stream)],
    ['known.plasticity', 'plasticity', plasticityFile(stream, 'millimeter')],
    ['inches.plasticity', 'plasticity', plasticityFile(stream, 'inch')],
  ];
  const sizes = [];
  for (const [name, format, bytes] of files) {
    const converted = native.to_step(bytes, name);
    const step = Buffer.from(converted.step).toString('latin1');
    const faces = (step.match(/ADVANCED_FACE\s*\(/g) ?? []).length;
    const solids = (step.match(/MANIFOLD_SOLID_BREP\s*\(/g) ?? []).length;
    check(converted.format === format, `${name}: the module reads ${format}, found ${converted.format}`);
    check(faces === known.faces && solids === 1, `${name}: ${known.faces} faces in one solid, found ${faces} in ${solids}`);
    const points = [...step.matchAll(/CARTESIAN_POINT\s*\(\s*'[^']*'\s*,\s*\(\s*([-+.\dE]+)/g)].map((m) => Math.abs(Number(m[1])));
    sizes.push(Math.max(...points));
    console.log(`  ${name}: ${faces} faces, ${solids} solid, furthest x ${sizes.at(-1).toFixed(3)}, ${JSON.parse(converted.warnings).length} warnings`);
    converted.free();
  }
  // a stream is in metres whatever unit the file shows its numbers in
  check(sizes.every((size) => Math.abs(size - sizes[0]) < 1e-6), 'the body is the same size in each file');
}

await testXt();
await testParasolidFiles();
for (const format of Object.keys(NATIVE)) await testNative(format);
console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`);
process.exitCode = failures === 0 ? 0 : 1;
