{ Untitled 1.vwx: written by Rodeo (File > Export > Export Script) on 2026-11-30. }
{ It draws the drawing's 2D objects again on design layers of the same names: 2 objects, in millimeters. }
PROCEDURE Drawing;
VAR
    fraction, display : LONGINT;
    format : INTEGER;
    upi : REAL;
    unitName, areaName : STRING;

    PROCEDURE Part1;
    BEGIN
        Layer('Design Layer-1');
        NameClass('None');
        FillPat(0);
        FillFore(0, 0, 0);
        FillBack(65535, 65535, 65535);
        PenPat(2);
        PenFore(10794, 40349, 36751);
        PenBack(10794, 40349, 36751);
        PenSize(255);
        Rect(0, 4000, 6000, 0);
        FillPat(1);
        FillFore(59367, 28527, 20817);
        FillBack(59367, 28527, 20817);
        PenFore(0, 0, 0);
        PenBack(65535, 65535, 65535);
        PenSize(10);
        Rect(1000, 2500, 2500, 1000);
    END;

BEGIN
    GetUnits(fraction, display, format, upi, unitName, areaName);
    IF Abs(upi - 25.4) > 0.000025 THEN
        AlrtDialog('This script draws in millimeters: set the drawing''s units so (File > Document Settings > Units), then run it again.')
    ELSE BEGIN
        Part1;
    END;
END;
RUN(Drawing);
