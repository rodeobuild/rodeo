# AutoLISP functions

Every function in Autodesk's AutoLISP reference, by family. Function names from Autodesk's AutoLISP extension for VS Code (github.com/Autodesk-AutoCAD/AutoLispExt, Apache-2.0), 2021 help data, grouped by Rodeo; a few names real programs use that the list leaves out are added to vlax.

Rodeo has **421 of 502**. This page is written by `web/scripts/plugin-ledger.ts` from the code: don't edit it by hand.

| Family | Calls | In Rodeo |
|---|---|---|
| Dialogs (DCL) | 23 | 23 |
| Asking the user | 24 | 24 |
| Commands and the screen | 14 | 14 |
| Entities and tables | 34 | 34 |
| Files | 28 | 20 |
| Express Tools (acet-) | 40 | 3 |
| Layer states | 14 | 7 |
| Arithmetic and math | 40 | 39 |
| Lists and strings | 32 | 32 |
| Control and types | 34 | 28 |
| System and variables | 13 | 13 |
| Other | 26 | 17 |
| Visual LISP (vl-) | 70 | 68 |
| ActiveX (vlax-) | 67 | 66 |
| Reactors (vlr-) | 43 | 33 |
| **All** | **502** | **421** |

### Dialogs (DCL) (23 of 23)

- [x] `action_tile`
- [x] `add_list`
- [x] `alert`
- [x] `client_data_tile`
- [x] `dimx_tile`
- [x] `dimy_tile`
- [x] `done_dialog`
- [x] `end_image`
- [x] `end_list`
- [x] `fill_image`
- [x] `get_attr`
- [x] `get_tile`
- [x] `load_dialog`
- [x] `mode_tile`
- [x] `new_dialog`
- [x] `set_tile`
- [x] `slide_image`
- [x] `start_dialog`
- [x] `start_image`
- [x] `start_list`
- [x] `term_dialog`
- [x] `unload_dialog`
- [x] `vector_image`

### Asking the user (24 of 24)

- [x] `entsel`
- [x] `getangle`
- [x] `getcorner`
- [x] `getdist`
- [x] `getint`
- [x] `getkword`
- [x] `getorient`
- [x] `getpoint`
- [x] `getreal`
- [x] `getstring`
- [x] `graphscr`
- [x] `grclear`
- [x] `grdraw`
- [x] `grread`
- [x] `grtext`
- [x] `grvecs`
- [x] `initget`
- [x] `nentsel`
- [x] `nentselp`
- [x] `prompt`
- [x] `redraw`
- [x] `ssget`
- [x] `textpage`
- [x] `textscr`

### Commands and the screen (14 of 14)

- [x] `acad_colordlg`
- [x] `acad_helpdlg`
- [x] `acad_strlsort`
- [x] `acad_truecolordlg`
- [x] `command`
- [x] `command-s`
- [x] `exit`
- [x] `help`
- [x] `menucmd`
- [x] `menugroup`
- [x] `quit`
- [x] `vl-cmdf`
- [x] `vlax-add-cmd`
- [x] `vlax-remove-cmd`

### Entities and tables (34 of 34)

- [x] `angle`
- [x] `assoc`
- [x] `dictadd`
- [x] `dictnext`
- [x] `dictremove`
- [x] `dictrename`
- [x] `dictsearch`
- [x] `distance`
- [x] `entdel`
- [x] `entget`
- [x] `entlast`
- [x] `entmake`
- [x] `entmakex`
- [x] `entmod`
- [x] `entnext`
- [x] `entupd`
- [x] `handent`
- [x] `inters`
- [x] `namedobjdict`
- [x] `osnap`
- [x] `polar`
- [x] `regapp`
- [x] `ssadd`
- [x] `ssdel`
- [x] `sslength`
- [x] `ssmemb`
- [x] `ssname`
- [x] `sssetfirst`
- [x] `tblnext`
- [x] `tblobjname`
- [x] `tblsearch`
- [x] `textbox`
- [x] `trans`
- [x] `xdroom`

### Files (20 of 28)

- [ ] `acet-file-attr`
- [ ] `acet-file-chdir`
- [x] `acet-file-copy`
- [ ] `acet-file-cwd`
- [ ] `acet-file-dir`
- [ ] `acet-file-mkdir`
- [ ] `acet-file-move`
- [ ] `acet-file-remove`
- [ ] `acet-file-rmdir`
- [x] `arxload`
- [x] `arxunload`
- [x] `close`
- [x] `findfile`
- [x] `getcfg`
- [x] `getenv`
- [x] `getfiled`
- [x] `load`
- [x] `open`
- [x] `prin1`
- [x] `princ`
- [x] `print`
- [x] `read`
- [x] `read-char`
- [x] `read-line`
- [x] `setcfg`
- [x] `setenv`
- [x] `write-char`
- [x] `write-line`

### Express Tools (acet-) (3 of 40)

- [ ] `acet-ent-geomextents`
- [ ] `acet-help`
- [ ] `acet-help-trap`
- [ ] `acet-ini-get`
- [ ] `acet-ini-set`
- [ ] `acet-layerp-mark`
- [ ] `acet-layerp-mode`
- [ ] `acet-laytrans`
- [ ] `acet-ms-to-ps`
- [ ] `acet-ps-to-ms`
- [ ] `acet-reg-del`
- [ ] `acet-reg-get`
- [ ] `acet-reg-machine-prodkey`
- [ ] `acet-reg-prodkey`
- [ ] `acet-reg-put`
- [ ] `acet-reg-user-prodkey`
- [ ] `acet-ss-drag-move`
- [ ] `acet-ss-drag-rotate`
- [ ] `acet-ss-drag-scale`
- [ ] `acet-str-collate`
- [ ] `acet-str-equal`
- [ ] `acet-str-find`
- [x] `acet-str-format`
- [x] `acet-str-replace`
- [ ] `acet-str-wcmatch`
- [ ] `acet-sys-beep`
- [ ] `acet-sys-command`
- [ ] `acet-sys-foreground`
- [ ] `acet-sys-keystate`
- [ ] `acet-sys-lasterr`
- [ ] `acet-sys-procid`
- [ ] `acet-sys-sleep`
- [ ] `acet-sys-spawn`
- [ ] `acet-sys-term`
- [ ] `acet-sys-wait`
- [x] `acet-ui-message`
- [ ] `acet-ui-pickdir`
- [ ] `acet-ui-status`
- [ ] `acet-ui-txted`
- [ ] `acet-util-ver`

### Layer states (7 of 14)

- [ ] `layerstate-addlayers`
- [ ] `layerstate-compare`
- [x] `layerstate-delete`
- [ ] `layerstate-export`
- [ ] `layerstate-getlastrestored`
- [x] `layerstate-getlayers`
- [x] `layerstate-getnames`
- [x] `layerstate-has`
- [ ] `layerstate-import`
- [ ] `layerstate-importfromdb`
- [ ] `layerstate-removelayers`
- [x] `layerstate-rename`
- [x] `layerstate-restore`
- [x] `layerstate-save`

### Arithmetic and math (39 of 40)

- [x] `*`
- [x] `+`
- [x] `-`
- [x] `/`
- [x] `/=`
- [x] `1+`
- [x] `1-`
- [ ] `3dsin`
- [x] `<`
- [x] `<=`
- [x] `=`
- [x] `>`
- [x] `>=`
- [x] `abs`
- [x] `angtof`
- [x] `angtos`
- [x] `atan`
- [x] `atof`
- [x] `atoi`
- [x] `boole`
- [x] `cos`
- [x] `cvunit`
- [x] `distof`
- [x] `exp`
- [x] `expt`
- [x] `fix`
- [x] `float`
- [x] `gcd`
- [x] `itoa`
- [x] `log`
- [x] `logand`
- [x] `logior`
- [x] `lsh`
- [x] `max`
- [x] `min`
- [x] `minusp`
- [x] `rem`
- [x] `rtos`
- [x] `sin`
- [x] `sqrt`

### Lists and strings (32 of 32)

- [x] `append`
- [x] `apply`
- [x] `ascii`
- [x] `caddr`
- [x] `cadr`
- [x] `car`
- [x] `cdr`
- [x] `chr`
- [x] `cons`
- [x] `foreach`
- [x] `last`
- [x] `length`
- [x] `list`
- [x] `listp`
- [x] `mapcar`
- [x] `member`
- [x] `nth`
- [x] `reverse`
- [x] `strcase`
- [x] `strcat`
- [x] `strlen`
- [x] `subst`
- [x] `substr`
- [x] `vl-every`
- [x] `vl-member-if`
- [x] `vl-position`
- [x] `vl-remove`
- [x] `vl-some`
- [x] `vl-sort`
- [x] `vl-sort-i`
- [x] `vl-string-search`
- [x] `wcmatch`

### Control and types (28 of 34)

- [ ] `*error*`
- [ ] `*pop-error-mode*`
- [ ] `*push-error-using-command*`
- [ ] `*push-error-using-stack*`
- [x] `and`
- [x] `atom`
- [x] `atoms-family`
- [x] `boundp`
- [x] `cond`
- [x] `defun`
- [x] `defun-q`
- [ ] `defun-q-list-ref`
- [ ] `defun-q-list-set`
- [x] `eq`
- [x] `equal`
- [x] `eval`
- [x] `gc`
- [x] `if`
- [x] `lambda`
- [x] `mem`
- [x] `not`
- [x] `null`
- [x] `numberp`
- [x] `or`
- [x] `progn`
- [x] `quote`
- [x] `repeat`
- [x] `set`
- [x] `setq`
- [x] `type`
- [x] `vl-catch-all-apply`
- [x] `vl-catch-all-error-message`
- [x] `vl-catch-all-error-p`
- [x] `while`

### System and variables (13 of 13)

- [x] `acad-pop-dbmod`
- [x] `acad-push-dbmod`
- [x] `acdimenableupdate`
- [x] `arx`
- [x] `autoarxload`
- [x] `autoload`
- [x] `getcname`
- [x] `getvar`
- [x] `initcommandversion`
- [x] `initdia`
- [x] `setvar`
- [x] `startapp`
- [x] `ver`

### Other (17 of 26)

- [ ] `acad_truecolorcli`
- [ ] `align`
- [x] `alloc`
- [ ] `cal`
- [x] `dumpallproperties`
- [x] `expand`
- [ ] `findtrustedfile`
- [x] `layoutlist`
- [ ] `mirror3d`
- [ ] `rotate3d`
- [x] `setfunhelp`
- [x] `setview`
- [ ] `showhtmlmodalwindow`
- [x] `snvalid`
- [ ] `solprof`
- [x] `ssgetfirst`
- [x] `ssnamex`
- [x] `tablet`
- [x] `terpri`
- [x] `trace`
- [x] `untrace`
- [x] `vlisp-compile`
- [ ] `vports`
- [x] `xdsize`
- [x] `zerop`
- [x] `~`

### Visual LISP (vl-) (68 of 70)

- [x] `vl-acad-defun`
- [x] `vl-acad-undefun`
- [x] `vl-bb-ref`
- [x] `vl-bb-set`
- [x] `vl-catch-all-apply`
- [x] `vl-catch-all-error-message`
- [x] `vl-catch-all-error-p`
- [x] `vl-cmdf`
- [x] `vl-consp`
- [x] `vl-directory-files`
- [x] `vl-doc-export`
- [x] `vl-doc-import`
- [x] `vl-doc-ref`
- [x] `vl-doc-set`
- [x] `vl-every`
- [x] `vl-exit-with-error`
- [x] `vl-exit-with-value`
- [x] `vl-file-copy`
- [x] `vl-file-delete`
- [x] `vl-file-directory-p`
- [x] `vl-file-rename`
- [x] `vl-file-size`
- [x] `vl-file-systime`
- [x] `vl-filename-base`
- [x] `vl-filename-directory`
- [x] `vl-filename-extension`
- [x] `vl-filename-mktemp`
- [x] `vl-get-resource`
- [x] `vl-list*`
- [x] `vl-list->string`
- [ ] `vl-list-exported-functions`
- [x] `vl-list-length`
- [x] `vl-list-loaded-vlx`
- [x] `vl-load-all`
- [x] `vl-load-com`
- [ ] `vl-load-reactors`
- [x] `vl-member-if`
- [x] `vl-member-if-not`
- [x] `vl-mkdir`
- [x] `vl-position`
- [x] `vl-prin1-to-string`
- [x] `vl-princ-to-string`
- [x] `vl-propagate`
- [x] `vl-registry-delete`
- [x] `vl-registry-descendents`
- [x] `vl-registry-read`
- [x] `vl-registry-write`
- [x] `vl-remove`
- [x] `vl-remove-if`
- [x] `vl-remove-if-not`
- [x] `vl-some`
- [x] `vl-sort`
- [x] `vl-sort-i`
- [x] `vl-string->list`
- [x] `vl-string-elt`
- [x] `vl-string-left-trim`
- [x] `vl-string-mismatch`
- [x] `vl-string-position`
- [x] `vl-string-right-trim`
- [x] `vl-string-search`
- [x] `vl-string-subst`
- [x] `vl-string-translate`
- [x] `vl-string-trim`
- [x] `vl-symbol-name`
- [x] `vl-symbol-value`
- [x] `vl-symbolp`
- [x] `vl-unload-vlx`
- [x] `vl-vbaload`
- [x] `vl-vbarun`
- [x] `vl-vlx-loaded-p`

### ActiveX (vlax-) (66 of 67)

- [x] `vlax-3d-point`
- [x] `vlax-add-cmd`
- [x] `vlax-create-object`
- [x] `vlax-curve-getarea`
- [x] `vlax-curve-getclosestpointto`
- [x] `vlax-curve-getclosestpointtoprojection`
- [x] `vlax-curve-getdistatparam`
- [x] `vlax-curve-getdistatpoint`
- [x] `vlax-curve-getendparam`
- [x] `vlax-curve-getendpoint`
- [x] `vlax-curve-getfirstderiv`
- [x] `vlax-curve-getparamatdist`
- [x] `vlax-curve-getparamatpoint`
- [x] `vlax-curve-getpointatdist`
- [x] `vlax-curve-getpointatparam`
- [x] `vlax-curve-getsecondderiv`
- [x] `vlax-curve-getstartparam`
- [x] `vlax-curve-getstartpoint`
- [x] `vlax-curve-isclosed`
- [x] `vlax-curve-isperiodic`
- [x] `vlax-curve-isplanar`
- [x] `vlax-dump-object`
- [x] `vlax-ename->vla-object`
- [x] `vlax-erased-p`
- [x] `vlax-for`
- [x] `vlax-get`
- [x] `vlax-get-acad-object`
- [x] `vlax-get-object`
- [x] `vlax-get-or-create-object`
- [x] `vlax-get-property`
- [x] `vlax-import-type-library`
- [x] `vlax-invoke`
- [x] `vlax-invoke-method`
- [x] `vlax-ldata-delete`
- [x] `vlax-ldata-get`
- [x] `vlax-ldata-list`
- [x] `vlax-ldata-put`
- [ ] `vlax-ldata-test`
- [x] `vlax-machine-product-key`
- [x] `vlax-make-safearray`
- [x] `vlax-make-variant`
- [x] `vlax-map-collection`
- [x] `vlax-method-applicable-p`
- [x] `vlax-object-released-p`
- [x] `vlax-product-key`
- [x] `vlax-property-available-p`
- [x] `vlax-put`
- [x] `vlax-put-property`
- [x] `vlax-read-enabled-p`
- [x] `vlax-release-object`
- [x] `vlax-remove-cmd`
- [x] `vlax-safearray->list`
- [x] `vlax-safearray-fill`
- [x] `vlax-safearray-get-dim`
- [x] `vlax-safearray-get-element`
- [x] `vlax-safearray-get-l-bound`
- [x] `vlax-safearray-get-u-bound`
- [x] `vlax-safearray-put-element`
- [x] `vlax-safearray-type`
- [x] `vlax-tmatrix`
- [x] `vlax-typeinfo-available-p`
- [x] `vlax-user-product-key`
- [x] `vlax-variant-change-type`
- [x] `vlax-variant-type`
- [x] `vlax-variant-value`
- [x] `vlax-vla-object->ename`
- [x] `vlax-write-enabled-p`

### Reactors (vlr-) (33 of 43)

- [x] `vlr-acdb-reactor`
- [x] `vlr-add`
- [x] `vlr-added-p`
- [x] `vlr-beep-reaction`
- [x] `vlr-command-reactor`
- [x] `vlr-current-reaction-name`
- [x] `vlr-data`
- [x] `vlr-data-set`
- [ ] `vlr-deepclone-reactor`
- [x] `vlr-docmanager-reactor`
- [x] `vlr-dwg-reactor`
- [ ] `vlr-dxf-reactor`
- [x] `vlr-editor-reactor`
- [ ] `vlr-insert-reactor`
- [x] `vlr-linker-reactor`
- [x] `vlr-lisp-reactor`
- [x] `vlr-miscellaneous-reactor`
- [x] `vlr-mouse-reactor`
- [x] `vlr-notification`
- [x] `vlr-object-reactor`
- [x] `vlr-owner-add`
- [x] `vlr-owner-remove`
- [x] `vlr-owners`
- [x] `vlr-pers`
- [ ] `vlr-pers-list`
- [x] `vlr-pers-p`
- [x] `vlr-pers-release`
- [ ] `vlr-reaction-name`
- [x] `vlr-reaction-set`
- [x] `vlr-reactions`
- [x] `vlr-reactors`
- [x] `vlr-remove`
- [x] `vlr-remove-all`
- [x] `vlr-set-notification`
- [x] `vlr-sysvar-reactor`
- [ ] `vlr-toolbar-reactor`
- [x] `vlr-trace-reaction`
- [x] `vlr-type`
- [x] `vlr-types`
- [ ] `vlr-undo-reactor`
- [ ] `vlr-wblock-reactor`
- [ ] `vlr-window-reactor`
- [ ] `vlr-xref-reactor`

### Also in Rodeo, not in the reference list

- `acet-calc-round`
- `acet-currentviewport-ename`
- `acet-dtor`
- `acet-dxf`
- `acet-error-init`
- `acet-error-restore`
- `acet-geom-cross-product`
- `acet-geom-delta-vector`
- `acet-geom-list-extents`
- `acet-geom-m-trans`
- `acet-geom-midpoint`
- `acet-geom-textbox`
- `acet-geom-vector-add`
- `acet-geom-vector-scale`
- `acet-geom-vertex-list`
- `acet-getvar`
- `acet-layer-locked`
- `acet-list-flatten`
- `acet-list-put-nth`
- `acet-list-to-ss`
- `acet-setvar`
- `acet-spinner`
- `acet-ss-new`
- `acet-ss-to-list`
- `acet-str-to-list`
- `acet-sysvar-restore`
- `acet-sysvar-set`
- `acet-ui-progress`
- `acet-ui-progress-done`
- `acet-ui-progress-init`
- `acet-ui-progress-safe`
- `acet-undo-begin`
- `acet-undo-end`
- `ads`
- `ai_abort`
- `autoxload`
- `caaaar`
- `caaadr`
- `caaar`
- `caadar`
- `caaddr`
- `caadr`
- `caar`
- `cadaar`
- `cadadr`
- `cadar`
- `caddar`
- `cadddr`
- `cdaaar`
- `cdaadr`
- `cdaar`
- `cdadar`
- `cdaddr`
- `cdadr`
- `cdar`
- `cddaar`
- `cddadr`
- `cddar`
- `cdddar`
- `cddddr`
- `cdddr`
- `cddr`
- `fnsplitl`
- `function`
- `getpropertyvalue`
- `ispropertyreadonly`
- `lcm`
- `rodeo:autoload-run`
- `safearray-value`
- `setpropertyvalue`
- `variant-value`
- `vl-arx-import`
- `vmon`
- `xload`
- `xstrcase`
- `xunload`
