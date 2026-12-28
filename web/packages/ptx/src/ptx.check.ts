// Checks the text point-cloud readers (read.ts: PTX, PTS, XYZ) and their detect rules under Node. Run from web/:
//   npx tsx packages/ptx/src/ptx.check.ts
// The PTX fixtures are the small public samples of PDAL's test set (BSD): the scans and matrices as they are there,
// their expected values as PDAL's unit test gives them (the first point of the colour sample is in that test, and
// the transformed point of the matrix sample). A generated file of 200,000 points runs across the megabyte pieces.

import { parsePts, parsePtx, parseXyz } from "./read.ts";
import { ptsSpec, ptxSpec, xyzSpec } from "./info.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const bytesOf = (s: string): Uint8Array => new TextEncoder().encode(s);
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

// one scan, 15 columns x 1 row, identity matrix: the points come out as they are (metres, so mm is 1000)
const NO_COLOR = `15
1
0 0 0
1 0 0
0 1 0
0 0 1
1 0 0 0
0 1 0 0
0 0 1 0
0 0 0 1
637012.240000 849028.310000 431.660000 0.034912
636896.330000 849087.700000 446.390000 0.004395
636784.740000 849106.660000 426.710000 0.028809
636699.380000 848991.010000 425.390000 0.024414
636601.870000 849018.600000 425.100000 0.030273
636451.970000 849250.590000 435.170000 0.011719
636326.710000 849372.280000 408.600000 0.000732
636268.210000 849260.730000 427.920000 0.050537
636198.790000 849238.090000 428.050000 0.034668
636145.600000 849170.470000 428.150000 0.030273
636037.530000 849338.450000 423.060000 0.035889
636043.770000 849006.040000 427.950000 0.018311
635883.430000 849390.780000 423.690000 0.015381
635869.160000 849206.430000 444.460000 0.000244
635795.240000 849310.430000 426.610000 0.035645`;

// two scans: a 2 x 2 one with the matrix diag(1, 1, 2) and the translation (600000, 800000, 400), then a 4 x 1 one
const MULTI = `2
2
600000.000000 800000.000000 400.000000
1 0 0
0 1 0
0 0 2
1 0 0 0
0 1 0 0
0 0 2 0
600000.000000 800000.000000 400.000000 1
37012.240000 49028.310000 15.830000 0.034912
36896.330000 49087.700000 23.195000 0.004395
36784.740000 49106.660000 13.355000 0.028809
36699.380000 48991.010000 12.695000 0.024414
4
1
0 0 0
1 0 0
0 1 0
0 0 1
1 0 0 0
0 1 0 0
0 0 1 0
0 0 0 1
637012.240000 849028.310000 431.660000 0.034912
636896.330000 849087.700000 446.390000 0.004395
636784.740000 849106.660000 426.710000 0.028809
636699.380000 848991.010000 425.390000 0.024414`;

// the 3 x 4 transform of PDAL's complex sample: a rotation and a translation; 4 points with no return (0 0 0) first and last
const COMPLEX = `2
6
-3.028748 -3.819741 -1.384333
0.999979 -0.003604 -0.005365
0.003613 0.999992 0.001630
0.005359 -0.001650 0.999984
0.999979 -0.003604 -0.005365 0
0.003613 0.999992 0.001630 0
0.005359 -0.001650 0.999984 0
-3.028748 -3.819741 -1.384333 1
0 0 0 0.500000 0 0 0
0 0 0 0.500000 0 0 0
0 0 0 0.500000 0 0 0
0 0 0 0.500000 0 0 0
-0.005630 0.645218 -0.440506 0.494911 33 38 24
-0.005630 0.646835 -0.440475 0.489845 31 37 24
-0.005600 0.650467 -0.441879 0.495094 30 37 23
-0.005600 0.647598 -0.438828 0.493263 31 37 23
0 0 0 0.500000 0 0 0
0 0 0 0.500000 0 0 0
0 0 0 0.500000 0 0 0
0 0 0 0.500000 0 0 0`;

{
  const c = parsePtx(bytesOf(NO_COLOR));
  check(c.count === 15 && c.mm === 1000 && c.version === "PTX", `no-colour sample: 15 points, metres (count ${c.count})`);
  check(c.xyz[0] === 637012.24 && c.xyz[1] === 849028.31 && c.xyz[2] === 431.66, "no-colour sample: the first point as written");
  check(c.intensity?.[0] === 2288 && c.rgb === undefined, `intensity 0.034912 is 2288 of 65535 (got ${c.intensity?.[0]})`);
  check(c.warnings.length === 0, "no-colour sample: no warnings");
}
{
  const c = parsePtx(bytesOf(MULTI));
  // the 2 x 2 scan's point 0 through diag(1, 1, 2) and the translation: z = 2 x 15.83 + 400
  check(c.count === 8, `two scans: 4 + 4 points (count ${c.count})`);
  check(near(c.xyz[0]!, 637012.24, 1e-6) && near(c.xyz[1]!, 849028.31, 1e-6) && near(c.xyz[2]!, 431.66, 1e-6), "two scans: first point through its matrix");
  // the 4 x 1 scan has the identity matrix, so its first point is as written
  check(near(c.xyz[12]!, 637012.24, 1e-6) && near(c.xyz[14]!, 431.66, 1e-6), "two scans: the second scan is its own, through its identity matrix");
  check(c.warnings.some((w) => /2 scans/.test(w)), "two scans: the warning says so");
}
{
  const c = parsePtx(bytesOf(COMPLEX));
  check(c.count === 4, `complex sample: the 4 points with a return (count ${c.count})`);
  // PDAL's test gives the first kept point's x as -3.034408 (float) after the matrix
  check(near(c.xyz[0]!, -3.034408, 1e-5) && near(c.xyz[1]!, -3.173781, 1e-5) && near(c.xyz[2]!, -1.82375, 1e-5), `complex sample: first point through the matrix (${c.xyz[0]}, ${c.xyz[1]}, ${c.xyz[2]})`);
  check(c.rgb !== undefined && c.rgb[0] === 33 && c.rgb[1] === 38 && c.rgb[2] === 24, "complex sample: colour 33 38 24 of the first kept point");
  check(c.warnings.some((w) => /8 points with no return/.test(w)), "complex sample: the missing points are named");
}
{
  // a generated file of 200,000 points with CRLF line ends and no final newline: runs across the 1 MiB pieces
  const rows: string[] = ["200000", "1", "0 0 0", "1 0 0", "0 1 0", "0 0 1", "1 0 0 0", "0 1 0 0", "0 0 1 0", "0 0 0 1"];
  for (let i = 0; i < 200000; i++) rows.push(`${i + 1} 2 3 0.5 10 20 30`);
  const text = rows.join("\r\n");
  const c = parsePtx(bytesOf(text));
  check(c.count === 200000 && c.xyz[3 * 199999] === 200000 && c.xyz[3 * 199999 + 2] === 3, `200,000 points across pieces, CRLF (count ${c.count})`);
  check(c.rgb?.[3 * 199999] === 10, "the last point's colour");
}
{
  const cut = parsePtx(bytesOf(MULTI.split("\n").slice(0, 16).join("\n")));
  check(cut.warnings.some((w) => /ends inside scan 2/.test(w)) && cut.count === 4, `a file cut inside a later scan's header keeps the scans before (count ${cut.count})`);
  const cutPoints = parsePtx(bytesOf(MULTI.split("\n").slice(0, 25).join("\n")));
  check(cutPoints.warnings.some((w) => /scan 2: 4 points declared, 1 in the file/.test(w)) && cutPoints.count === 5, `a file cut inside a scan's points keeps the points it has (count ${cutPoints.count})`);
}
for (const bad of ["", "abc\n1\n0 0 0\n", "2\n2\nx y z\n"]) {
  let refused = false;
  try {
    parsePtx(bytesOf(bad));
  } catch {
    refused = true;
  }
  check(refused, `refused, not read: ${JSON.stringify(bad.slice(0, 12))}`);
}
{
  check(ptxSpec.detect(bytesOf(NO_COLOR)) === true, "detect: a PTX sample is PTX");
  check(ptsSpec.detect(bytesOf("3\n1 2 3\n4 5 6\n7 8 9\n")) === true, "detect: a PTS file is PTS");
  check(ptxSpec.detect(bytesOf("3\n1 2 3\n4 5 6\n7 8 9\n")) === false, "detect: a PTS file is not PTX");
  check(xyzSpec.detect(bytesOf("1 2 3\n")) === false, "xyz has no signature: detect is false");
}
{
  const pts = parsePts(bytesOf("3\n1 2 3 10 255 0 0\n4 5 6 20 0 255 0\n7 8 9 30 0 0 255\n"));
  check(pts.count === 3 && pts.rgb?.[3] === 0 && pts.rgb?.[4] === 255, "PTS: 3 points with colour");
  check(pts.intensity?.[0] === 0 && pts.intensity?.[2] === 65535, "PTS: intensity stretched across the file's own range");
  const short = parsePts(bytesOf("5\n1 2 3\n4 5 6\n"));
  check(short.count === 2 && short.warnings.some((w) => /5 points declared/.test(w)), "PTS: a short file says what it has");
}
{
  const x = parseXyz(bytesOf("1 2 3\n4 5 6\nbad line\n7 8 9\n"));
  check(x.count === 3 && x.warnings.some((w) => /1 lines/.test(w)), "XYZ: 3 points, the bad line left out and named");
  const xi = parseXyz(bytesOf("1 2 3 0\n4 5 6 100\n"));
  check(xi.count === 2 && xi.intensity?.[1] === 65535, "XYZ: a 4th column is intensity");
  const xc = parseXyz(bytesOf("1 2 3 255 0 0\n4 5 6 0 255 0\n"));
  check(xc.count === 2 && xc.rgb?.[0] === 255 && xc.rgb?.[4] === 255, "XYZ: 6 columns are colour");
  const csv = parseXyz(bytesOf("X,Y,Z,R,G,B\n1.5, 2,3,10,20,30\n4;5;6;0;255;0\n"));
  check(csv.count === 2 && csv.xyz[0] === 1.5 && csv.rgb?.[1] === 20 && csv.rgb?.[4] === 255 && !csv.intensity, "XYZ: commas and semicolons split a line as spaces do");
  const both = parseXyz(bytesOf("1 2 3 -500 9 8 7\n4 5 6 1200 6 5 4\n"));
  check(both.rgb?.[0] === 9 && both.intensity?.[0] === 0 && both.intensity?.[1] === 65535, "XYZ: intensity then colour");
  const cc = parseXyz(bytesOf("1 2 3 200 100 50 0.0 0.0 1.0\n4 5 6 20 10 5 0.0 1.0 0.0\n"));
  check(cc.count === 2 && cc.rgb?.[3] === 20 && !cc.intensity, "XYZ: colour then normals, the normals left out");
  const normals = parseXyz(bytesOf("1 2 3 0 0 1\n4 5 6 0 1 0\n"));
  check(normals.count === 2 && !normals.rgb && !normals.intensity, "XYZ: normals alone are no colour");
  let grid = "";
  try {
    parseXyz(bytesOf("ncols 4\nnrows 2\nxllcorner 0\n1 2 3 4\n1 2 3 4\n"));
  } catch (e) {
    grid = String(e);
  }
  check(/height grid/.test(grid), "an Esri height grid is refused by name");
  const two = parsePts(bytesOf("2\n1 2 3 5 1 2 3\n4 5 6 7 1 2 3\n1\n7 8 9 9 4 5 6\n"));
  check(two.count === 3 && two.warnings.length === 0, "PTS: a second scan's count is a count, not a bad line");
}

console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
