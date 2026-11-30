// Node check of the RhinoScript translator (lib/_rvb.py) and its Rhino adapter (lib/_rvb_rhino.py).
// Each case is a small VBScript program with the output VBScript gives for it; every line of output is
// one assertion. Error cases check the error's name, its message and its RhinoScript line. Drawing cases
// check the steps the script records. Scripts run with the computer's python3 over the vs module (no
// browser). Run from web/: npx tsx src/features/python/rhino/rvb.check.ts

import assert from "node:assert/strict";
import { blankSnapshot, LAYER, ranRhino, runRhino, type VsOutcome } from "./rhinoCheck.ts";

let count = 0;
/** One assertion: equal, by deep comparison. */
function expect(label: string, actual: unknown, want: unknown): void {
  count++;
  assert.deepEqual(actual, want, label);
}
/** One assertion: the program failed with this error: its name, the text its message has, and its RhinoScript line. */
function fails(label: string, r: VsOutcome, text: string, line: number | null): void {
  count++;
  assert.equal(r.error?.name, "Error", `${label}: ${r.error ? r.error.message : "no error"}`);
  assert.ok(String(r.error?.message).includes(text), `${label}: message "${r.error?.message}" lacks "${text}"`);
  count++;
  assert.equal(r.error?.line, line, `${label}: error line`);
}

/** The Python that runs a RhinoScript text: translated by _rvb.translate, then exec'd over the runtime. */
function vbRun(vb: string): string {
  return `import _rvb
src, where = _rvb.translate(${JSON.stringify(vb)})
exec(compile(src, "script.rvb", "exec"), _rvb.runtime())
`;
}
/** Runs a RhinoScript text and returns the outcome (its own error in outcome.error). */
const vb = (text: string): VsOutcome => runRhino(vbRun(text));

/** A case: each printed line is one assertion, and the program ran without error. */
function cases(group: string, list: [string, string, string[]][]): void {
  for (const [label, code, want] of list) {
    const r = vb(code);
    count++;
    assert.equal(r.error, null, `${group} / ${label}: ${r.error ? `${r.error.name} line ${r.error.line}: ${r.error.message}` : ""}`);
    const got = r.printed.replace(/\n$/, "").split("\n");
    expect(`${group} / ${label}: number of lines`, got.length, want.length);
    want.forEach((w, i) => expect(`${group} / ${label} / line ${i + 1}`, got[i], w));
  }
}

// ---- expressions and built-in functions -------------------------------------------------------

cases("arithmetic", [
  ["division and integer division", `Rhino.Print 7 / 2
Rhino.Print 7 \\ 2
Rhino.Print -7 \\ 2
Rhino.Print 7 Mod 3
Rhino.Print -7 Mod 2`, ["3.5", "3", "-3", "1", "-1"]],
  ["power and precedence", `Rhino.Print -2 ^ 2
Rhino.Print 2 ^ 3 ^ 2
Rhino.Print 2 + 3 * 4
Rhino.Print (2 + 3) * 4
Rhino.Print 10 - 4 - 3`, ["-4", "64", "14", "20", "3"]],
  ["string plus and ampersand", `Rhino.Print "a" & 1 & 2.5
Rhino.Print "1" + "2"
Rhino.Print 1 + "2"
Rhino.Print "3" * "4"
Rhino.Print "x" & 2 + 3`, ["a12.5", "12", "3", "12", "x5"]],
  ["numbers and literals", `Rhino.Print &HFF
Rhino.Print &O10
Rhino.Print 1E2
Rhino.Print 1E-3
Rhino.Print 1.5 + 0.25
Rhino.Print &H23&`, ["255", "8", "100", "0.001", "1.75", "35"]],
  ["comparison and logic", `Rhino.Print (1 < 2) And (3 > 4)
Rhino.Print (1 < 2) Or (3 > 4)
Rhino.Print Not (1 = 1)
Rhino.Print 5 And 3
Rhino.Print True Xor False
Rhino.Print -1 Or 0
Rhino.Print "abc" = "ABC"
Rhino.Print "abc" <> "ABC"`, ["False", "True", "False", "1", "True", "-1", "False", "True"]],
  ["constants", `Rhino.Print vbCrLf = Chr(13) & Chr(10)
Rhino.Print vbTab = Chr(9)
Rhino.Print vbRed
Rhino.Print RGB(1, 2, 3)
Rhino.Print vbYes
Rhino.Print vbOKOnly + vbInformation`, ["True", "True", "255", "197121", "6", "64"]],
]);

cases("strings", [
  ["length, slices and search", `Rhino.Print Len("hello")
Rhino.Print Left("hello", 2) & "|" & Right("hello", 2) & "|" & Mid("hello", 2, 3)
Rhino.Print InStr("hello", "l") & " " & InStrRev("hello", "l") & " " & InStr(3, "hello", "l")
Rhino.Print InStr("hello", "z")
Rhino.Print Mid("hello", 3)`, ["5", "he|lo|ell", "3 4 3", "0", "llo"]],
  ["case, trim and build", `Rhino.Print UCase("ab") & LCase("CD")
Rhino.Print "[" & Trim("  x  ") & "][" & LTrim(" y ") & "][" & RTrim(" z ") & "]"
Rhino.Print "[" & Space(2) & "]" & String(3, "*") & String(2, 65)
Rhino.Print Replace("a-b-c", "-", "+")
Rhino.Print StrReverse("abc")
Rhino.Print Join(Split("a,b,c", ","), "/")
Rhino.Print Chr(65) & Asc("a")`, ["ABcd", "[x][y ][ z]", "[  ]***AA", "a+b+c", "cba", "a/b/c", "A97"]],
  ["quotes and line continuation", `Rhino.Print "He said ""hi"""
s = "one " & _
    "two"
Rhino.Print s`, ['He said "hi"', "one two"]],
  ["comments and colons", `' a whole line comment
Rem another comment
x = 1 : y = 2 ' trailing
Rhino.Print x + y`, ["3"]],
  ["StrComp and Filter", `Rhino.Print StrComp("a", "b")
Rhino.Print StrComp("b", "b")
Rhino.Print UBound(Filter(Array("apple", "berry", "apricot"), "ap"))`, ["-1", "0", "1"]],
]);

cases("conversion and maths", [
  ["conversions", `Rhino.Print CStr(12) & " " & CInt("7") + 1 & " " & CDbl("2.5") * 2
Rhino.Print CBool(0) & " " & CBool(5)
Rhino.Print CInt(2.5) & " " & CInt(3.5)
Rhino.Print CStr(1.5) & " " & CStr(True)
Rhino.Print CStr(1234567.0)`, ["12 8 5", "False True", "2 4", "1.5 True", "1234567"]],
  ["maths", `Rhino.Print Int(-2.5) & " " & Fix(-2.5) & " " & Round(2.5) & " " & Round(3.5)
Rhino.Print Abs(-3) & " " & Sgn(-9) & " " & Sqr(16) & " " & Hex(255) & " " & Oct(8)
Rhino.Print Exp(0) & " " & Log(1) & " " & Sin(0) & " " & Cos(0)
Rhino.Print FormatNumber(1234.5) & " " & FormatNumber(-2)
Rhino.Print Round(Rhino.Pi * 100) & " " & Round(Rhino.ToRadians(180) * 1000)`, ["-3 -2 2 4", "3 -1 4 FF 10", "1 0 0 1", "1,234.50 -2.00", "314 3142"]],
  ["types", `Rhino.Print TypeName(5) & " " & TypeName("x") & " " & TypeName(1.5) & " " & TypeName(True)
Rhino.Print IsNumeric("12") & " " & IsNumeric("x")
Rhino.Print IsArray(Array(1)) & " " & IsNull(Null) & " " & IsEmpty(Empty)
Rhino.Print VarType("a") & " " & IsObject(5)
Rhino.Print UBound(Array(1, 2, 3)) & " " & LBound(Array(1, 2, 3))`, ["Integer String Double Boolean", "True False", "True True True", "8 False", "2 0"]],
]);

// ---- procedures, ByRef, arrays --------------------------------------------------------------

cases("procedures", [
  ["function and recursion", `Function Twice(n)
  Twice = n * 2
End Function
Function Fact(n)
  If n <= 1 Then
    Fact = 1
    Exit Function
  End If
  Fact = n * Fact(n - 1)
End Function
Rhino.Print Twice(21)
Rhino.Print Fact(5)`, ["42", "120"]],
  ["sub, call forms and Exit Sub", `Sub Say(t)
  Rhino.Print "say " & t
End Sub
Sub Quit()
  Rhino.Print "before"
  Exit Sub
  Rhino.Print "never"
End Sub
Say "a"
Call Say("b")
Quit
Rhino.Print "after"`, ["say a", "say b", "before", "after"]],
  ["Option Explicit, Call Main at the top", `Option Explicit
Call Main()
Sub Main()
  Rhino.Print "main"
End Sub`, ["main"]],
  ["Sub Main with Call at the end", `Option Explicit
Dim g
g = 5
Sub Main()
  g = g + 1
  Rhino.Print g
End Sub
Main`, ["6"]],
  ["Optional arguments and missing", `Sub Opt(a, Optional b)
  If IsMissing(b) Then
    Rhino.Print "no b " & a
  Else
    Rhino.Print "b " & b
  End If
End Sub
Opt 1
Opt 2, 3
Opt 4,`, ["no b 1", "b 3", "no b 4"]],
  ["module-level variable from a procedure", `Dim total
total = 0
Sub Add(n)
  total = total + n
End Sub
Add 2
Add 5
Rhino.Print total`, ["7"]],
]);

cases("ByRef and ByVal", [
  ["ByRef is the default", `Sub Bump(x)
  x = x + 1
End Sub
n = 1
Bump n
Rhino.Print n`, ["2"]],
  ["ByVal does not write back", `Sub BumpVal(ByVal x)
  x = x + 100
End Sub
n = 1
BumpVal n
Rhino.Print n`, ["1"]],
  ["ByRef through two procedures", `Sub Inner(ByRef v)
  v = v * 10
End Sub
Sub Outer(ByRef w)
  Inner w
  w = w + 1
End Sub
a = 4
Outer a
Rhino.Print a`, ["41"]],
  ["ByRef inside an expression", `Function AddTo(ByRef acc, n)
  acc = acc + n
  AddTo = acc * 2
End Function
total = 1
r = AddTo(total, 5) + AddTo(total, 1)
Rhino.Print total & " " & r`, ["7 26"]],
  ["array elements change through a ByVal array", `Sub Fill(ByVal a)
  a(0) = "set"
End Sub
Dim arr(1)
Fill arr
Rhino.Print arr(0)`, ["set"]],
]);

cases("arrays", [
  ["Dim gives n+1 elements", `Dim a(5)
Rhino.Print UBound(a)
a(5) = 9
Rhino.Print a(5) & " " & IsEmpty(a(0))`, ["5", "9 True"]],
  ["ReDim Preserve grows and keeps values", `ReDim arr(1)
arr(0) = "a": arr(1) = "b"
ReDim Preserve arr(3)
Rhino.Print UBound(arr) & " " & arr(1) & " [" & arr(3) & "]"`, ["3 b []"]],
  ["ReDim without Preserve clears", `ReDim arr(2)
arr(0) = 5
ReDim arr(1)
Rhino.Print IsEmpty(arr(0))`, ["True"]],
  ["Erase keeps the size", `Dim q(4)
q(1) = 3
Erase q
Rhino.Print UBound(q) & " " & IsEmpty(q(1))`, ["4 True"]],
  ["two dimensions", `Dim m(2, 3)
m(2, 3) = 23
Rhino.Print m(2, 3) & " " & UBound(m, 1) & " " & UBound(m, 2)`, ["23 2 3"]],
  ["nested points pts(i)(0)", `Function Pts()
  Dim a(1)
  a(0) = Array(0, 0, 0)
  a(1) = Array(3, 4, 0)
  Pts = a
End Function
p = Pts()
Rhino.Print p(1)(0) & "," & p(1)(1) & " ubound " & UBound(p)`, ["3,4 ubound 1"]],
  ["For Each over an array", `Dim arr2(2)
arr2(1) = 7
t = 0
For Each x In arr2
  t = t + 1
Next
Rhino.Print t`, ["3"]],
]);

// ---- statements ---------------------------------------------------------------------------------

cases("branches", [
  ["single-line If with Else", `k = 2
If k = 2 Then Rhino.Print "two" Else Rhino.Print "other"
If k = 1 Then Rhino.Print "no" Else Rhino.Print "else ok"
If k = 2 Then k = 5: Rhino.Print "single " & k`, ["two", "else ok", "single 5"]],
  ["block If, ElseIf, Else", `For n = 1 To 3
  If n = 1 Then
    Rhino.Print "one"
  ElseIf n = 2 Then
    Rhino.Print "two"
  Else
    Rhino.Print "many"
  End If
Next`, ["one", "two", "many"]],
  ["Select Case numbers, lists, Is and Else", `For Each t In Array(1, 2, 4, 9)
  Select Case t
    Case 1, 2
      Rhino.Print "small"
    Case Is > 3
      Rhino.Print "big"
    Case Else
      Rhino.Print "none"
  End Select
Next`, ["small", "small", "big", "big"]],
  ["Select Case strings and ranges", `For Each s In Array("a", "b", "c", 7)
  Select Case s
    Case "a": Rhino.Print "is a"
    Case "b", "c": Rhino.Print "is b or c"
    Case 5 To 9: Rhino.Print "in range"
  End Select
Next`, ["is a", "is b or c", "is b or c", "in range"]],
]);

cases("loops", [
  ["For with Step, and negative Step", `s = ""
For i = 1 To 5 Step 2
  s = s & i
Next
Rhino.Print s
s = ""
For i = 10 To 1 Step -4
  s = s & i & ";"
Next
Rhino.Print s & " i=" & i`, ["135", "10;6;2; i=-2"]],
  ["Exit For keeps the counter", `For i = 1 To 10
  If i = 4 Then Exit For
Next
Rhino.Print "exit at " & i`, ["exit at 4"]],
  ["While and Do Until", `w = 0
While w < 3
  w = w + 1
Wend
Rhino.Print "wend " & w
Do Until w <= 0
  w = w - 1
Loop
Rhino.Print "until " & w`, ["wend 3", "until 0"]],
  ["Do While, Do Loop While and Exit Do", `n = 0
Do While n < 2
  n = n + 1
Loop
Rhino.Print n
m = 0
Do
  m = m + 1
Loop While m < 4
Rhino.Print m
Do
  m = m + 10
  Exit Do
Loop
Rhino.Print m`, ["2", "4", "14"]],
  ["Do Until before the body", `w = 0
Do Until w >= 2
  w = w + 1
Loop
Rhino.Print "du " & w`, ["du 2"]],
  ["For Each over a Dictionary gives items", `Set d = CreateObject("Scripting.Dictionary")
d.Add "a", 3
d.Add "b", 4
t = 0
For Each v In d.Items
  t = t + v
Next
Rhino.Print t`, ["7"]],
]);

cases("With and dictionary", [
  ["With a Rhino object", `With Rhino
  .Print "with " & Len("ab")
End With`, ["with 2"]],
  ["Dictionary: Add, Exists, Item, default member", `Set d = CreateObject("Scripting.Dictionary")
d.Add "k1", 10
d.Add "k2", 20
d("k3") = 30
Rhino.Print d.Count & " " & d.Exists("k2") & " " & d.Item("k1") & " " & d("k3")
d.Item("k1") = 11
Rhino.Print d("k1")
d.Remove "k2"
Rhino.Print d.Count & " " & d.Exists("k2")
Rhino.Print Join(d.Keys, ",")`, ["3 True 10 30", "11", "2 False", "k1,k3"]],
]);

cases("declarations and small statements", [
  ["Const, Public and Private at script level", `Option Explicit
Const LIMIT = 3, NAME = "abc"
Public pub
Private priv
pub = 4
priv = pub + 1
Sub Show()
  Rhino.Print LIMIT & NAME & " " & pub & " " & priv
End Sub
Show`, ["3abc 4 5"]],
  ["If IsNull then Exit Sub", `Sub Work(x)
  If IsNull(x) Then Exit Sub
  Rhino.Print "work " & x
End Sub
Work Null
Work 2`, ["work 2"]],
  ["Is Nothing and Set", `Set d = Nothing
Rhino.Print (d Is Nothing)
Set d = CreateObject("Scripting.Dictionary")
Rhino.Print (d Is Nothing)`, ["True", "False"]],
  ["Rnd, Randomize, Year and FormatPercent", `Randomize 1
r = Rnd
Rhino.Print (r >= 0) And (r < 1)
Rhino.Print Year(Now) > 2000
Rhino.Print FormatPercent(0.5)
Rhino.Print Len(vbNullString) & " " & (vbNewLine = vbCrLf)`, ["True", "True", "50.00%", "0 True"]],
  ["Empty and Null both answer IsNull for a Rodeo script", `Dim e
Rhino.Print IsEmpty(e)
Rhino.Print IsNull(Null)`, ["True", "True"]],
]);

{
  // a file: the wrapper gives the script a temporary path (variable tmppath), so nothing is written into the repo
  const code = `import _rvb, tempfile, os
src, where = _rvb.translate(${JSON.stringify(`Set fso = CreateObject("Scripting.FileSystemObject")
Set f = fso.CreateTextFile(tmppath, True)
f.WriteLine "one"
f.Write "two"
f.Close
Rhino.Print fso.FileExists(tmppath)
Set g2 = fso.OpenTextFile(tmppath, 1)
Rhino.Print g2.ReadLine
Rhino.Print g2.AtEndOfStream
Rhino.Print g2.ReadAll
Rhino.Print fso.FileExists(tmppath & "x")`)})
g = _rvb.runtime()
g["v_tmppath"] = os.path.join(tempfile.mkdtemp(), "t.txt")
exec(compile(src, "script.rvb", "exec"), g)
`;
  const r = runRhino(code);
  count++;
  assert.equal(r.error, null, `files: ${r.error?.message}`);
  const got = r.printed.trim().split("\n");
  expect("files: the file exists after it is written", got[0], "True");
  expect("files: ReadLine gives the first line", got[1], "one");
  expect("files: AtEndOfStream is False before the rest is read", got[2], "False");
  expect("files: ReadAll gives the rest", got[3], "two");
  expect("files: a missing file is not there", got[4], "False");
}

// ---- errors and their lines -----------------------------------------------------------------

cases("On Error Resume Next", [
  ["division by zero sets Err.Number 11", `On Error Resume Next
x = 1 / 0
Rhino.Print "after " & Err.Number
Err.Clear
Rhino.Print Err.Number
On Error GoTo 0`, ["after 11", "0"]],
  ["an unknown Rhino method is error 438", `On Error Resume Next
x = Rhino.NoSuchThing(1)
Rhino.Print "err " & Err.Number & " " & (Err.Number <> 0)
Err.Clear
On Error GoTo 0`, ["err 438 True"]],
  ["statements after the failing one keep going", `On Error Resume Next
Set o = CreateObject("Excel.Application")
Rhino.Print "still here " & (Err.Number <> 0)
Err.Clear
Rhino.Print "cleared " & Err.Number`, ["still here True", "cleared 0"]],
]);

// ---- Rhino adapter ------------------------------------------------------------------------------

cases("Rhino adapter", [
  ["Print writes VBScript's text", `Rhino.Print 8.0
Rhino.Print 2 ^ 3
Rhino.Print 1.0 / 4`, ["8", "8", "0.25"]],
  ["Pi and ToDegrees", `Rhino.Print Round(Rhino.Pi, 4)
Rhino.Print Rhino.ToDegrees(Rhino.PiOver2)`, ["3.1416", "90"]],
  ["atan2 and asin", `Rhino.Print Round(Rhino.Atan2(1, 1) * 4, 4)
Rhino.Print Rhino.ASin(1) * 2 = Rhino.Pi`, ["3.1416", "True"]],
]);

// ---- error cases: the name, the text, the line ----------------------------------------------

{
  const r = vb(`Sub Main()
  Dim x
  x = 1
  x = Rhino.AddThing(x)
  Rhino.Print x
End Sub
Main`);
  fails("an unknown Rhino method", r, "Rhino.AddThing isn't available in Rodeo yet", 4);
}
{
  const r = vb(`Sub Main()
  Dim a
  a = 1
  Rhino.Print a
  b = a / 0
End Sub
Main`);
  fails("a runtime error maps to its line", r, "Division by zero", 5);
}
{
  const r = vb(`Sub Main()
  Dim x
  x = 1
  x = y.zz
  Rhino.Print x
End Sub
Main`);
  fails("an error on line 4", r, "Object doesn't support", 4);
}
{
  const r = vb(`Sub Main()
  Dim a
  a = 1 +
End Sub`);
  fails("a syntax error names its line", r, "RhinoScript: expected an expression, found the end of the line", 3);
}
{
  const r = vb(`Sub Main()
  If x Then
  Rhino.Print 1
`);
  fails("a block with no End", r, "has no end", 4);
}
{
  const r = vb(`Sub Main()
  Set o = CreateObject("Excel.Application")
End Sub
Main`);
  fails("CreateObject of an object that doesn't exist here", r, "CreateObject(Excel.Application) isn't available in Rodeo", 2);
}
{
  const r = vb(`Sub Main()
  Rhino.Print 1
  Execute "Rhino.Print 2"
End Sub
Main`);
  fails("Execute is not run", r, "Execute isn't available in Rodeo yet", 3);
}
{
  const r = vb(`Sub Main()
  Rhino.Print 1
  DoSomethingElse 5
End Sub
Main`);
  fails("a routine the script doesn't define fails when reached", r, "DoSomethingElse", 3);
}
{
  const r = vb(`Class Thing
End Class`);
  fails("Class blocks are not translated", r, "Class blocks aren't supported", 1);
}
{
  const r = vb(`Sub Main()
  x = #1/2/2011#
End Sub`);
  fails("date literals are not translated", r, "date literals", 2);
}
{
  const r = vb(`Sub Main()
  Exit Do
End Sub`);
  fails("Exit Do with no loop", r, "Exit Do", 2);
}
{
  const r = vb(`Sub Two(a, b)
End Sub
Two 1, 2, 3`);
  fails("too many arguments fails when the call runs", r, "Wrong number of arguments", 3);
}

// ---- drawing: the steps a script records ---------------------------------------------------------

function drawing(): ReturnType<typeof blankSnapshot> {
  return blankSnapshot();
}

{
  // a loop that adds lines: three flat lines, each from Array(0,0,0)-style points, in millimetres
  const r = ranRhino(`import _rvb
src, where = _rvb.translate(${JSON.stringify(`Option Explicit
Sub Main()
  Dim i
  For i = 0 To 2
    Rhino.AddLine Array(0, 0, 0), Array(i, 10, 0)
  Next
End Sub
Call Main()
`)})
exec(compile(src, "script.rvb", "exec"), _rvb.runtime())
`, { snapshot: drawing() });
  expect("a loop of AddLine makes three steps", r.ops.length, 3);
  expect("a loop of AddLine: each step is an add", r.ops.map((o) => o[0]), ["add", "add", "add"]);
  expect("the first line ends at x = 0", (r.ops[0] as any)[3].b, { x: 0, y: 10 });
  expect("the third line ends at x = 2", (r.ops[2] as any)[3].b, { x: 2, y: 10 });
  expect("the lines go on the active layer", (r.ops[1] as any)[2], LAYER);
}
{
  const r = ranRhino(`import _rvb
src, where = _rvb.translate(${JSON.stringify(`Sub Main()
  Dim p
  Set p = Rhino.AddLine(Array(1, 2, 0), Array(3, 4, 0))
  Rhino.Print Len(p) > 0
  Rhino.Print Rhino.Distance(Array(0, 0, 0), Array(3, 4, 0))
End Sub
Main
`)})
exec(compile(src, "script.rvb", "exec"), _rvb.runtime())
`, { snapshot: drawing() });
  expect("AddLine returns an id a script can keep", r.printed.trim().split("\n")[0], "True");
  expect("Distance gives a plain number", r.printed.trim().split("\n")[1], "5");
}
{
  const r = ranRhino(`import _rvb
src, where = _rvb.translate(${JSON.stringify(`Sub Main()
  Dim p
  p = Rhino.PointAdd(Array(1, 2, 0), Array(3, 4, 0))
  Rhino.Print p(0) & "," & p(1)
End Sub
Main
`)})
exec(compile(src, "script.rvb", "exec"), _rvb.runtime())
`, { snapshot: drawing() });
  expect("a point comes back as a list a script can index", r.printed.trim(), "4,6");
}

// ---- the Python helpers the adapter uses ---------------------------------------------------------

{
  const r = runRhino(`import _rvb_rhino as a
print(a._in("objectcolor", (5, 256 * 2 + 1)))
print(a._out("objectcolor", (1, 2, 3)))
print(a._out("x", ((1.0, 2.0, 3.0),)))
print(a._in("colorredvalue", (7,)))
`, { snapshot: drawing() });
  expect("a colour integer becomes (r, g, b) for ObjectColor", r.printed.trim().split("\n")[0], "[5, (1, 2, 0)]");
  expect("ObjectColor's (r, g, b) result is the integer", r.printed.trim().split("\n")[1], "197121");
  expect("a tuple result comes back as nested lists", r.printed.trim().split("\n")[2], "[[1.0, 2.0, 3.0]]");
  expect("ColorRedValue takes the integer as is", r.printed.trim().split("\n")[3], "[(7, 0, 0)]");
}

// ---- the helpers the translator reads ------------------------------------------------------------

{
  const r = runRhino(`import _rvb
toks = _rvb.rhino_members("x = Rhino.AddLine(a)\\n' Rhino.Hidden\\nRhino.Print \\"Rhino.Quoted\\"")
print(toks)
`);
  expect("rhino_members lists calls and skips comments and strings", r.printed.trim(), "[('addline', 1), ('print', 3)]");
}
{
  const r = runRhino(`import _rvb
src, where = _rvb.translate("Rhino.Print 1\\nRhino.Print 2\\n")
print(len(src.splitlines()) == len(where))
print(where[-3:])
`);
  expect("the line map has one entry per Python line", r.printed.trim().split("\n")[0], "True");
}

console.log(`RhinoScript translator: ok (${count} assertions)`);
