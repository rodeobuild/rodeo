# SketchUp plug-ins in Rodeo

SketchUp plug-ins are Ruby extensions: `.rb` scripts, often packed into an `.rbz` zip with a loader file, that SketchUp loads and runs against its Ruby API. Rodeo runs SketchUp extensions' Ruby with ruby.wasm (CRuby 3.4 built for WebAssembly), and the SketchUp API is written in Ruby over Rodeo's drawing. Most everyday use works on the open drawing: the geometry classes, faces, edges, groups and components, layers and materials, menus, toolbars, message boxes, HTML dialogs and custom tools. The rows below say exactly what is checked, what works in part, and what is missing.

## What people ship

| Kind | Files | Written in | Rodeo |
|---|---|---|---|
| Ruby script | `.rb` | Ruby | Runs: no network or temp folder |
| Packaged extension (6 of 80 plug-ins looked at) | `.rbz` | Ruby, zipped with a loader file | Runs: no network or temp folder |
| Encrypted script (none of 80 looked at) | `.rbe`, `.rbs` | Ruby, encrypted by the author | Can't run: encrypted |
| Compiled extension (none of 80 looked at) | `.so`, `.bundle`, `.dll` | C or C++, machine code | Can't run: machine code |
| Dynamic component | `.skp` component with behaviour attributes | Attributes, plus Ruby where a behaviour needs code | Not yet: the behaviour calls are not there |
| LayOut script | `.rb` run by LayOut | Ruby, `Layout::` classes | Not yet: no LayOut classes |

## The ledger

### Loading and packaging

- [ ] **Register the extension**: `Sketchup.register_extension` (used by 72 of 80 plug-ins looked at). Lists the extension in the Extension Manager and loads it at start-up when it is turned on. *Partly:* the main file runs as soon as the extension is registered, whatever its load-on-start flag says; the extension is listed under Plug-ins › Plug-ins from Other Programs, not in SketchUp's Extension Manager, and there is no start-up loading.
- [x] **Name, description, creator, copyright and version**: `SketchupExtension#description`, `#creator`, `#copyright`, `#version` (description used by 72 of 80, creator 71, copyright 68).
- [x] **Extension object**: `SketchupExtension.new`, `#check`, `#uncheck`, `#loaded?`, `#load_on_start?`, `#registered?`, `#load_error`. Says whether the extension is turned on and whether it loaded.
- [x] **Load a Ruby file**: `Sketchup.require` (used by 17 of 80). Loads a file from the extension's folder.
- [x] **Load SketchUp's helper file**: `require 'sketchup.rb'` (used by 55 of 80).
- [x] **Load the extension manager helper**: `require 'extensions.rb'` (used by 61 of 80).
- [x] **Mark a file as loaded**: `file_loaded`, `file_loaded?`. Stops a file loading twice when two loaders ask for it.
- [x] **Find a bundled file**: `Sketchup.find_support_file` (used by 9 of 80), `Sketchup.find_support_files`. Finds an image or HTML page in the plug-in folders.
- [x] **Standard library JSON**: `require 'json'` (used by 29 of 80).
- [x] **Standard library file utilities**: `require 'fileutils'` (used by 14 of 80).
- [x] **Standard library sets**: `require 'set'` (used by 10 of 80).
- [x] **Standard library string I/O**: `require 'stringio'` (used by 9 of 80).
- [ ] **Standard library temporary folders**: `require 'tmpdir'` (used by 9 of 80). *Partly:* the library loads, but the Ruby build has no temporary folder.
- [x] **Standard library paths**: `require 'pathname'` (used by 5 of 80).
- [x] **The .rbz package**: a zip with the loader file at the top and a folder of the same name holding the scripts. The loader requires them. Dropping an `.rbz` on the window installs it and loads it.
- [x] **The root loader file**: the `.rb` beside the folder. It creates the `SketchupExtension` and calls `Sketchup.register_extension`.

### The language

- [x] **Points**: `Geom::Point3d` (used by 41 of 80): `Geom::Point3d.new`, `#distance`, `#offset`, `#transform`, `#vector_to`, `#to_a`.
- [x] **Vectors**: `Geom::Vector3d` (used by 32 of 80): `#length`, `#normalize`, `#cross`, `#dot`, `#angle_between`, `#parallel?`.
- [ ] **Transformations**: `Geom::Transformation` (used by 38 of 80): `.new`, `.translation`, `.rotation`, `.scaling`, `.axes`, `#inverse`, `#*`. *Partly:* `.new`, `.rotation`, `.scaling`, `.axes`, `#inverse` and `#*` are checked; `.translation` is not.
- [x] **Colours**: `Sketchup::Color` (used by 28 of 80): `.new` with red, green, blue and alpha, `#red`, `#blend`, `#to_i`.
- [x] **Bounding boxes**: `Geom::BoundingBox` (used by 16 of 80): `#add`, `#min`, `#max`, `#center`, `#contains?`.
- [ ] **Polygon meshes**: `Geom::PolygonMesh` (used by 11 of 80): `#add_point`, `#add_polygon`, `#points`, `#polygons`, `#set_uv`. *Partly:* all but `#points` are checked.
- [x] **Metric and imperial lengths**: `Numeric#mm`, `#cm`, `#m`, `#km`, `#inch`, `#feet`, `#yard`, `#mile`. Lengths are kept in inches.
- [x] **Text to length**: `String#to_l`. Reads a length typed as text.
- [x] **Length to text**: `Length#to_s` (shows the length in the model's units), `Length#to_f` (inches).
- [x] **Angles**: `Numeric#degrees`, `Numeric#radians`.
- [x] **Line and plane intersections**: `Geom.intersect_line_plane` (used by 13 of 80), `Geom.intersect_line_line` (6), `Geom.intersect_plane_plane` (4).
- [x] **Closest points between lines**: `Geom.closest_points` (used by 8 of 80).
- [x] **Weighted sum of points or vectors**: `Geom.linear_combination` (used by 9 of 80).
- [x] **Best-fit plane through points**: `Geom.fit_plane_to_points` (used by 5 of 80).
- [x] **Point inside a polygon**: `Geom.point_in_polygon_2D` (used by 5 of 80).
- [x] **Language strings**: `LanguageHandler#[]`, `#strings`, `#resource_path`. Reads a plug-in's localised strings from its `Resources` folder.
- [x] **Ruby version**: Rodeo runs Ruby 3.4, from ruby.wasm. Code that needs a newer Ruby will not run.

### Reading the drawing

- [x] **The open model**: `Sketchup.active_model` (used by 73 of 80).
- [x] **Model entities**: `Sketchup::Model#entities` (`entities` used by 50 of 80).
- [x] **Selection**: `Sketchup::Model#selection` (used by 48 of 80), `Sketchup::Selection#each`, `#first`, `#include?`, `#length`.
- [x] **Component definitions in the model**: `Sketchup::Model#definitions` (used by 25 of 80).
- [ ] **Faces**: `Sketchup::Face` (used by 35 of 80): `#area`, `#normal`, `#plane`, `#vertices`, `#edges`, `#outer_loop`, `#loops`, `#mesh`, `#classify_point`. *Partly:* all are in; each face has its own edge objects, so an edge shared by two faces is not the same object in both.
- [ ] **Edges**: `Sketchup::Edge` (used by 27 of 80): `#start`, `#end`, `#length`, `#faces`, `#vertices`, `#line`, `#curve`. *Partly:* all are in, and `#faces` finds the faces that share the edge's two ends; each face has its own edge objects, so an edge shared by two faces is not the same object in both.
- [x] **Vertices and loops**: `Sketchup::Vertex#position`, `Sketchup::Loop#edges`, `#outer?`.
- [x] **Groups**: `Sketchup::Group` (used by 33 of 80): `#definition`, `#entities`, `#transformation`, `#volume`.
- [x] **Component instances**: `Sketchup::ComponentInstance` (used by 32 of 80): `#definition`, `#transformation`, `#volume`.
- [ ] **Component definitions**: `Sketchup::ComponentDefinition#instances` (used by 14 of 80), `#entities`, `#count_instances`, `#name`, `#group?`. *Partly:* `#entities`, `#count_instances` and `#name` are checked; `#instances` and `#group?` are not.
- [x] **Bounds**: `Sketchup::Drawingelement#bounds`, `Sketchup::Model#bounds`.
- [ ] **Find and identify entities**: `Sketchup::Model#find_entity_by_id`, `#find_entity_by_persistent_id`, `Entity#entityID`, `#persistent_id`, `#valid?`, `#deleted?`, `#typename`, `#parent`. *Partly:* the entity calls work; the two `find_entity_by_` calls on the model are left out.
- [ ] **Ray tests**: `Sketchup::Model#raytest`. *Partly:* returns the point and path of the first face hit, or nil; the wysiwyg flag is ignored, so hidden faces are hit too.
- [ ] **Georeferenced models**: `Sketchup::Model#georeferenced?`, `#point_to_latlong`, `#latlong_to_point`, `#point_to_utm`, `#utm_to_point`, `#crs_location`, and `Geom::LatLong`, `Geom::UTM`. *Partly:* `#georeferenced?` answers no; the conversions are left out, and `Geom::LatLong` and `Geom::UTM` hold numbers without converting them.
- [ ] **Camera**: `Sketchup::Camera` (used by 4 of 80): `#eye`, `#target`, `#up`, `#fov`, `#focal_length`, `#perspective?`. *Partly:* `#eye`, `#fov`, `#perspective?` and `Camera.new` are checked; `#focal_length` is not, and setting the camera does not move the editor's view.
- [x] **Active path and active entities**: `Sketchup::Model#active_entities`, `#active_path`, `#active_view`, `#active_layer`.

### Drawing and changing objects

- [x] **Start and commit one undo step**: `Sketchup::Model#start_operation`, `#commit_operation` (both used by 47 of 80).
- [x] **Abort a group of changes**: `Sketchup::Model#abort_operation` (used by 22 of 80).
- [x] **Undo and redo**: `Sketchup.undo` (used by 11 of 80), `Sketchup.redo`.
- [x] **Add a group**: `Entities#add_group` (used by 28 of 80).
- [x] **Add a face**: `Entities#add_face` (used by 23 of 80). Makes a face from points or from edges.
- [x] **Add a line**: `Entities#add_line` (used by 16 of 80).
- [x] **Add an arc**: `Entities#add_arc`.
- [x] **Add a circle**: `Entities#add_circle`.
- [ ] **Add a curve**: `Entities#add_curve`. *Partly:* joins the points with straight edges, not a curve, and no check runs it.
- [x] **Add edges**: `Entities#add_edges`.
- [x] **Add an n-gon**: `Entities#add_ngon`.
- [ ] **Add a copy**: `Entities#add_copy`. Not there.
- [ ] **Add a component instance**: `Entities#add_instance`. *Partly:* the instance is drawn as a group, not as a component instance.
- [ ] **Add an image**: `Entities#add_image`. Not there.
- [x] **Add text**: `Entities#add_text`.
- [ ] **Add 3D text**: `Entities#add_3d_text`. Not there.
- [x] **Add a construction line**: `Entities#add_cline`.
- [x] **Add a construction point**: `Entities#add_cpoint`.
- [ ] **Add a snap point**: `Entities#add_snap`. Not there.
- [ ] **Add a linear dimension**: `Entities#add_dimension_linear`. Not there.
- [ ] **Add a radial dimension**: `Entities#add_dimension_radial`. Not there.
- [ ] **Add a section plane**: `Entities#add_section_plane`. Not there.
- [x] **Add faces from a mesh**: `Entities#add_faces_from_mesh`.
- [x] **Fill from a mesh**: `Entities#fill_from_mesh`.
- [x] **Erase entities**: `Entities#erase_entities` (used by 18 of 80), and `Drawingelement#erase!` for one entity.
- [x] **Push or pull a face**: `Face#pushpull`. Pushes a box out or in, with or without copy, and a zero push changes nothing.
- [ ] **Follow a profile along a path**: `Face#followme`. *Partly:* sweeps the face along the path's straight segments; the profile is moved, not turned, so bends leave gaps. Checked with a straight path.
- [x] **Transform entities in one call**: `Entities#transform_entities`.
- [ ] **Transform one group or component**: `Group#transform!`, `ComponentInstance#transform!`, `Group#move!`. *Partly:* `Group#transform!` is checked; `Group#move!` works but is not checked, and component instances are not checked. A group has no placement of its own.
- [ ] **Intersect entities**: `Entities#intersect_with`. Not there.
- [ ] **Solid tools**: `Group#union`, `#subtract`, `#intersect`, `#trim`, `#split`, `#outer_shell`. Not there.
- [x] **Explode a group or component**: `Group#explode`, `ComponentInstance#explode`.
- [ ] **Make unique or make a component**: `Group#make_unique`, `ComponentInstance#make_unique`, `Group#to_component`. *Partly:* `ComponentInstance#make_unique` and `Group#to_component` are checked. `Group#make_unique` returns the group and does nothing.
- [x] **Selection changes**: `Sketchup::Selection#add`, `#remove`, `#toggle`, `#invert`, `#clear`.
- [ ] **Text and dimension edits**: `Sketchup::Text#text=`, `#point=`, `Sketchup::Dimension#text=`. *Partly:* `Text#text=` is checked; `Text#point=` is defined but not checked, and dimensions are not there.

### Layers, blocks, materials and other tables

- [ ] **Entity attributes**: `Sketchup::Entity#set_attribute` (used by 19 of 80), `#get_attribute` (used by 18 of 80), `#delete_attribute`. *Partly:* values are kept while the page is open and are not saved in the drawing.
- [ ] **Attribute dictionaries**: `Sketchup::Entity#attribute_dictionary` (used by 14 of 80), `Sketchup::AttributeDictionary#[]`, `#each_pair`, `#keys`. *Partly:* `attribute_dictionary`, `[]` and `keys` are checked; `each` is there but `each_pair` is not. Dictionaries last while the page is open and are not saved in the drawing.
- [ ] **Definitions list**: `Sketchup::DefinitionList#add`, `#load`, `#load_from_url`, `#unique_name`, `#purge_unused`. *Partly:* `#add`, `#unique_name` and `#purge_unused` are checked; `#load` and `#load_from_url` are left out.
- [x] **Materials**: `Sketchup::Model#materials` (used by 17 of 80), `Sketchup::Materials#add`, `#current=`, `#unique_name`.
- [ ] **Material properties**: `Sketchup::Material#color=`, `#alpha=`, `#texture=`, `#name=`. *Partly:* colour, alpha and name are set and read back, and the colour reaches the drawing; `#texture=` keeps the file path, but no image is shown.
- [ ] **Material on an entity**: `Drawingelement#material=`, `Face#material=`, `Face#back_material=`. *Partly:* the front material is drawn; `#back_material=` is kept in Ruby but not drawn.
- [ ] **Texture images**: `Sketchup.create_texture_writer` (used by 6 of 80), `Sketchup::TextureWriter#load`, `#write`, `Sketchup::Texture#width`, `#height`, `#write`. Not there.
- [ ] **Texture mapping on a face**: `Face#set_texture_projection`, `#get_texture_projection`, `#position_material`, `#clear_texture_position`, `#get_UVHelper`. Not there.
- [ ] **Layers (tags)**: `Sketchup::Model#layers`, `Model#tags`, `Sketchup::Layers#add`, `#add_folder`, `#purge_unused`, `#unique_name`. *Partly:* `#layers`, `#add`, `#purge_unused` and `#unique_name` work; `#add_folder` is not there.
- [ ] **Layer properties**: `Sketchup::Layer#name`, `#visible=`, `#color`, `#line_style`, `#folder=`, `#page_behavior=`. *Partly:* `#name`, `#visible=`, `#color` and `#page_behavior=` are checked; `#folder=` is not there, and `#line_style` always gives nil.
- [x] **Layer of an entity**: `Drawingelement#layer=`, `Drawingelement#layer`. `Model#active_layer=` sets the current layer.
- [ ] **Hide and show entities**: `Drawingelement#hidden=`, `Drawingelement#visible=`. *Partly:* `#hidden=` is checked; `#visible=` is defined but no check covers it.
- [ ] **Pages (scenes)**: `Sketchup::Pages#add`, `#selected_page=`, `Sketchup::Page#update`, `#label`. *Partly:* pages can be added, selected, updated and labelled, and kept for the session; none are shown in the editor.
- [ ] **What a page keeps**: `Sketchup::Page#use_camera=`, `#use_hidden_objects=`, `#use_hidden_layers=`, `#use_style=`, `#delay_time=`, `#transition_time=`. *Partly:* the delay and transition times are checked; the `use_` settings are kept for the session but not checked, and nothing is shown.
- [ ] **Styles**: `Sketchup::Model#styles`, `Sketchup::Styles#add_style`, `#selected_style=`, `#update_selected_style`, `Sketchup::Style#name`. *Partly:* the default style is listed and named; `#add_style` is refused, and nothing is shown.
- [ ] **Shadows**: `Sketchup::Model#shadow_info`, `Sketchup::ShadowInfo#[]=`. *Partly:* the settings can be read and set, and are checked; they are kept for the session and shown nowhere.
- [ ] **Dynamic component behaviour**: `Sketchup::ComponentDefinition#behavior`, `Sketchup::Behavior#snapto=`, `#cuts_opening=`, `#always_face_camera=`. Not checked.
- [ ] **Classifications**: `Sketchup::ComponentDefinition#add_classification`, `#set_classification_value`, `Sketchup::Classifications#load_schema`. Not there.
- [ ] **Images in the model**: `Sketchup::Image#width`, `#height`, `#origin`, `#transformation`, `Sketchup::ImageRep`. Not checked.

### Asking the user

- [x] **Message boxes**: `UI.messagebox` (used by 44 of 80). The page's answer comes back to Ruby, and the box's type and title are shown.
- [x] **Input boxes**: `UI.inputbox` (used by 12 of 80). Text, Integer, Float and Length defaults are read back as their own types; a drop-down list is shown; a cancelled box gives false.
- [x] **Save file panel**: `UI.savepanel` (used by 12 of 80). Gives the chosen path, or nil when cancelled.
- [x] **Open file panel**: `UI.openpanel` (used by 7 of 80). Gives the chosen path, and the file's bytes can be read from Ruby.
- [x] **Choose a folder**: `UI.select_directory`.
- [x] **Status text**: `Sketchup.status_text=` (used by 22 of 80), `Sketchup.set_status_text`.
- [x] **Measurements box**: `Sketchup.vcb_label=` (used by 12 of 80), `Sketchup.vcb_value=` (used by 12 of 80).
- [ ] **Formatted measurements**: `Sketchup.format_length`, `#format_area`, `#format_volume`, `#format_angle` (used by 3 of 80), `#format_degrees`. *Partly:* all but `#format_volume` are checked; `#format_volume` is not there.
- [ ] **Beep**: `UI.beep` (used by 12 of 80). `UI.play_sound` plays a sound file. *Partly:* both calls run without error; no sound is played.
- [ ] **Notifications**: `UI::Notification.new`, `#message=`, `#on_accept`, `#on_dismiss`, `#show` (used by 6 of 80). *Partly:* the text shows in the editor as a plain message, not as a notification; the accept and dismiss blocks are checked, and this has not been tried in a browser.

### Dialogs and windows a plug-in builds

- [x] **Create and show an HTML dialog**: `UI::HtmlDialog.new`, `#show`, `#show_modal`, `#visible?`, `#bring_to_front`, `#close` (`UI::HtmlDialog` used by 22 of 80).
- [x] **Load a page into an HTML dialog**: `UI::HtmlDialog#set_file` (used by 31 of 80), `#set_url`, `#set_html`. A script or stylesheet beside the page is inlined, and an image beside it becomes part of the page.
- [x] **Callbacks from the page**: `UI::HtmlDialog#add_action_callback` (used by 38 of 80). The block runs when the page calls the name.
- [x] **The sketchup. object in the page**: JavaScript calls `sketchup.<name>(...)` and the Ruby block for that name receives the arguments, as text.
- [x] **Run JavaScript from Ruby**: `UI::HtmlDialog#execute_script` (used by 34 of 80).
- [ ] **Dialog size**: `UI::HtmlDialog#set_size` (used by 20 of 80), `#get_size`, `#set_content_size`, `#get_content_size`. *Partly:* `#set_size` and `#get_size` work; the two content-size calls are not there.
- [x] **Dialog position**: `UI::HtmlDialog#set_position`, `#get_position`, `#center`.
- [x] **Closing a dialog**: `UI::HtmlDialog#set_on_closed`, `#set_can_close`. A close that the can-close block refuses leaves the window open.
- [ ] **Web dialog class**: `UI::WebDialog` (used by 26 of 80): `#show`, `#show_modal`, `#set_file`, `#set_url`, `#set_html`, `#set_on_close`, `#add_action_callback`, `#execute_script`. *Partly:* all but `#show_modal` are checked; `#show_modal` returns at once and does not wait for the window to close, as SketchUp's does.
- [ ] **Web dialog size and background**: `UI::WebDialog#set_size`, `#min_width=`, `#max_width=`, `#set_position`, `#set_background_color`, `#get_default_dialog_color`. *Partly:* `#set_size`, `#min_width=`, `#set_position` and `#set_background_color` are checked; `#max_width=` is not checked, and `#get_default_dialog_color` is not there.
- [ ] **Web dialog form values and security**: `UI::WebDialog#get_element_value`, `#allow_actions_from_host`, `#set_full_security`, `#post_url`. *Partly:* `#get_element_value` and `#set_full_security` are checked; `#allow_actions_from_host` and `#post_url` are not there.

### Menus, toolbars and commands

- [x] **Add a menu**: `UI.menu` (used by 63 of 80). Plug-in menus go under Plug-ins.
- [x] **Menu items**: `Sketchup::Menu#add_item` (`add_item` used by 77 of 80).
- [x] **Submenus**: `Sketchup::Menu#add_submenu` (used by 42 of 80).
- [x] **Separators**: `Sketchup::Menu#add_separator` (used by 31 of 80).
- [x] **Commands**: `UI::Command` (used by 46 of 80): `.new`, `#menu_text=`, `#tooltip=`, `#status_bar_text=`, `#small_icon=`, `#large_icon=`, `#set_validation_proc`.
- [x] **Toolbars**: `UI::Toolbar` (used by 29 of 80): `.new`, `#add_item`, `#add_separator`, `#show`, `#hide`, `#restore`, `#visible?`. A small SVG, PNG or JPEG icon shows on the button.
- [x] **Toolbar lookup**: `UI.toolbar` (used by 5 of 80), `UI.toolbar_names`, `UI.toolbar_visible?`, `UI.set_toolbar_visible`.
- [ ] **Context menus**: `UI.add_context_menu_handler` (used by 18 of 80). *Partly:* the handlers are run on each right-click and their items are kept in the same order; the items are not shown in Rodeo's right-click menu yet.
- [ ] **Controls**: `UI.add_control`, `UI.remove_control` (used by 3 of 80). Not there.
- [ ] **Run a built-in command**: `Sketchup.send_action` (used by 3 of 80). The API stubs mark it deprecated. *Partly:* the undo and redo actions run; any other action is not done.

### Tools and drawing on the view

- [ ] **Start and stop a tool**: `Sketchup::Model#select_tool`, `Sketchup::Tools#push_tool`, `#pop_tool`, `#active_tool`. The `Sketchup::Tool` class is used by 29 of 80. *Partly:* `select_tool` (which calls `push_tool`), `pop_tool` and `active_tool` are checked; no check calls `push_tool` on its own.
- [x] **Tool activation and suspend**: `Sketchup::Tool#activate`, `#deactivate`, `#suspend`, `#resume`.
- [ ] **Left mouse button**: `Sketchup::Tool#onLButtonDown`, `#onLButtonUp`, `#onLButtonDoubleClick`. *Partly:* a left press reaches `onLButtonDown`, and clicks work in the browser; `onLButtonUp` and `onLButtonDoubleClick` are sent but not checked. Tools get mouse events in the plan view only.
- [ ] **Right and middle mouse buttons**: `Sketchup::Tool#onRButtonDown`, `#onRButtonUp`, `#onRButtonDoubleClick`, `#onMButtonDown`, `#onMButtonUp`, `#onMButtonDoubleClick`. *Partly:* a right press and release reach `onRButtonDown` and `onRButtonUp`, which are not checked; `onRButtonDoubleClick` is never sent. The page keeps the middle button for panning, so the middle-button methods are never called. Plan view only.
- [ ] **Mouse movement**: `Sketchup::Tool#onMouseMove`, `#onMouseEnter`, `#onMouseLeave`, `#onMouseWheel`. *Partly:* all four are checked; tools get pointer events in the plan view only.
- [ ] **Keys**: `Sketchup::Tool#onKeyDown`, `#onKeyUp`, `#onReturn`, `#onCancel`. *Partly:* `onKeyDown`, `onReturn` and `onCancel` are checked; `onKeyUp` is not. Esc cancels, and a second Esc ends the tool.
- [ ] **Measurements box input for a tool**: `Sketchup::Tool#enableVCB?`, `#onUserText`. *Partly:* both are checked; the typed input reaches tools in the plan view only.
- [ ] **Tool cursor, drawing and menu**: `Sketchup::Tool#onSetCursor`, `#draw`, `#getExtents`, `#getMenu`. *Partly:* all four are checked; they work in the plan view only.
- [ ] **Input points**: `Sketchup::InputPoint` (used by 17 of 80): `.new`, `#pick`, `#position`, `#face`, `#edge`, `#vertex`, `#display?`, `#tooltip`. *Partly:* `#pick`, `#position`, `#edge`, `#display?`, `#tooltip` and the endpoint, midpoint, centre, intersection and on-edge snaps are checked; `#face` and `#vertex` are not.
- [x] **Picking objects under the cursor**: `Sketchup::PickHelper` (`View#pick_helper` used by 20 of 80): `#do_pick`, `#picked_element`, `#picked_face`, `#best_picked`, `#count`, `#window_pick`.
- [ ] **Inference lock and screen to model**: `Sketchup::View#lock_inference`, `#inference_locked?`, `#screen_coords`, `#pixels_to_model`, `#pickray`. *Partly:* `#screen_coords`, `#pixels_to_model` and `#pickray` are checked. `#lock_inference` and `#inference_locked?` only keep a flag; the editor's inference is not locked.
- [ ] **Overlays**: `Sketchup::Overlay` (used by 5 of 80): `#start`, `#stop`, `#draw`, `#enabled=`, `#onMouseMove`. `Sketchup::OverlaysManager` holds them. Not there.
- [x] **Draw lines and points on the view**: `Sketchup::View#draw_line`, `#draw_lines`, `#draw_polyline`, `#draw_points`.
- [x] **Draw with GL types**: `Sketchup::View#draw` with `GL_LINES`, `GL_QUADS`, `GL_POLYGON` (`draw` used by 25 of 80).
- [ ] **Draw text and 2D overlays**: `Sketchup::View#draw_text`, `#text_bounds`, `#draw2d`. *Partly:* `#draw_text` and `#draw2d` are checked; `#text_bounds` is not there.
- [x] **Drawing colour and line style**: `Sketchup::View#drawing_color=`, `#line_width=`, `#line_stipple=`.
- [ ] **Refresh and camera on the view**: `Sketchup::View#invalidate`, `#refresh`, `#zoom_extents`, `#camera`. *Partly:* `#invalidate`, `#refresh` and `#camera` work; `#zoom_extents` is defined but does not move the editor's view.

### Events

- [x] **Add and remove observers**: `Sketchup.add_observer` (used by 22 of 80), `Sketchup.remove_observer` (used by 9 of 80).
- [x] **Timers**: `UI.start_timer` (used by 36 of 80), `UI.stop_timer` (used by 9 of 80).
- [ ] **App observer**: `Sketchup::AppObserver` (used by 21 of 80): `onNewModel`, `onOpenModel`, `onActivateModel`, `onCloseModel`, `onQuit`, `onExtensionsLoaded`, `onUnloadExtension`. *Partly:* `onNewModel` and `onOpenModel` run; the others are defined but never called.
- [ ] **Model observer**: `Sketchup::ModelObserver` (used by 9 of 80): `onTransactionStart`, `onTransactionCommit`, `onTransactionAbort`, `onTransactionUndo`, `onTransactionRedo`, `onTransactionEmpty`, `onDeleteModel`, `onEraseAll`, `onExplode`, `onPlaceComponent`, `onSaveModel`, `onPreSaveModel`, `onPostSaveModel`, `onActivePathChanged`, `onPidChanged`. *Partly:* the start, commit, abort and undo callbacks run and are checked; `onActivePathChanged` runs when the active path is set, and is not checked. The others are defined but never called.
- [ ] **Entities observer**: `Sketchup::EntitiesObserver` (used by 2 of 80): `onElementAdded`, `onElementModified`, `onElementRemoved`, `onEraseEntities`, `onActiveSectionPlaneChanged`. *Partly:* `onElementAdded` and `onEraseEntities` run and are checked; `onElementModified` and `onElementRemoved` run but are not checked; `onActiveSectionPlaneChanged` is never called.
- [ ] **Entity observer**: `Sketchup::EntityObserver` (used by 3 of 80): `onChangeEntity`, `onEraseEntity`. Never called.
- [ ] **Definitions observer**: `Sketchup::DefinitionsObserver` (used by 2 of 80): `onComponentAdded`, `onComponentRemoved`, `onComponentPropertiesChanged`, `onComponentTypeChanged`. *Partly:* `onComponentAdded` runs; the others are never called.
- [ ] **Definition observer**: `Sketchup::DefinitionObserver` (used by 1 of 80): `onComponentInstanceAdded`, `onComponentInstanceRemoved`. Never called.
- [ ] **Instance observer**: `Sketchup::InstanceObserver` (used by 1 of 80): `onOpen`, `onClose`. Never called.
- [x] **Selection observer**: `Sketchup::SelectionObserver` (used by 11 of 80): `onSelectionBulkChange`, `onSelectionAdded`, `onSelectionCleared`, `onSelectionRemoved`.
- [ ] **Pages observer**: `Sketchup::PagesObserver` (used by 3 of 80): `onElementAdded`, `onElementRemoved`, `onContentsModified`. *Partly:* `onElementAdded` and `onContentsModified` run and are checked; `onElementRemoved` is never called.
- [ ] **Layers observer**: `Sketchup::LayersObserver` (used by 2 of 80): `onLayerAdded`, `onLayerRemoved`, `onLayerChanged`, `onCurrentLayerChanged`, `onRemoveAllLayers`, and the folder callbacks. *Partly:* `onLayerAdded`, `onLayerChanged` and `onCurrentLayerChanged` run; the rest are never called.
- [ ] **Materials observer**: `Sketchup::MaterialsObserver` (used by 2 of 80): `onMaterialAdd`, `onMaterialRemove`, `onMaterialChange`, `onMaterialSetCurrent`, `onMaterialRefChange`, `onMaterialUndoRedo`. *Partly:* `onMaterialAdd`, `onMaterialChange`, `onMaterialSetCurrent` and `onMaterialRemove` run; the other two are never called.
- [ ] **View observer**: `Sketchup::ViewObserver` (used by 3 of 80): `onViewChanged`, `onScaleFactorChange`. Never called.
- [x] **Tools observer**: `Sketchup::ToolsObserver` (used by 4 of 80): `onActiveToolChanged`, `onToolStateChanged`.
- [ ] **Shadow observer**: `Sketchup::ShadowInfoObserver` (used by 2 of 80): `onShadowInfoChanged`. Never called.
- [ ] **Rendering options observer**: `Sketchup::RenderingOptionsObserver`: `onRenderingOptionsChanged`. Never called.
- [ ] **Options provider observer**: `Sketchup::OptionsProviderObserver` (used by 2 of 80): `onOptionsProviderChanged`. Never called.
- [ ] **Environments observer**: `Sketchup::EnvironmentsObserver`: `onEnvironmentAdd`, `onEnvironmentChange`, `onEnvironmentRemove`, `onEnvironmentSetCurrent`. Never called.
- [ ] **Dimension observer**: `Sketchup::DimensionObserver` (used by 1 of 80): `onTextChanged`. Never called.
- [ ] **Frame change observer**: `Sketchup::FrameChangeObserver` (used by 1 of 80): `frameChange`. Never called.

### Files, settings and the system

- [x] **Read a setting**: `Sketchup.read_default` (used by 25 of 80).
- [x] **Write a setting**: `Sketchup.write_default` (used by 23 of 80).
- [x] **SketchUp version**: `Sketchup.version` (used by 26 of 80), `Sketchup.version_number`. Rodeo reports SketchUp 24.0.553.
- [x] **Platform**: `Sketchup.platform` (used by 21 of 80). Rodeo reports macOS.
- [ ] **Pro and 64-bit checks**: `Sketchup.is_pro?` (used by 9 of 80), `Sketchup.is_64bit?` (used by 7 of 80). *Partly:* `is_pro?` answers yes and is checked; `is_64bit?` is not there.
- [x] **Locale**: `Sketchup.get_locale` (used by 10 of 80), `Sketchup.os_language`.
- [ ] **Temporary folder**: `Sketchup.temp_dir` (used by 5 of 80). *Partly:* gives `/tmp`, but the Ruby build has no temporary folder.
- [x] **Resource files**: `Sketchup.get_resource_path` (used by 3 of 80).
- [ ] **Web requests**: `Sketchup::Http::Request#start`, `#status`, `#body`, `#headers`, `#set_download_progress_callback`. Not there.
- [ ] **Open and save models**: `Sketchup.open_file` (used by 5 of 80; marked deprecated in the stubs), `Sketchup.file_new`, `Sketchup::Model#save`, `#save_copy`. Not there: `open_file` answers false and nothing opens or saves.
- [ ] **Importers**: `Sketchup.register_importer` (used by 4 of 80), `Sketchup::Importer#load_file`, `#file_extension`, `#supports_options?`, `#do_options`. *Partly:* `register_importer` records the importer's name and extension and lists it; importing with it is not there.
- [ ] **Exporters and image export**: `Sketchup::Model#export`, `Sketchup::View#write_image`, `Sketchup::Model#import`. Not there.
- [ ] **Console**: `Sketchup::Console#show`, `#hide`, `#clear`, `#visible?`. *Partly:* `puts` and `print` are checked; `show`, `hide` and `clear` return true and do nothing, and `visible?` is not there.
- [x] **Installed extensions**: `Sketchup.extensions` (used by 3 of 80), `Sketchup::ExtensionsManager`.
- [x] **Open a web page**: `UI.openURL` (used by 19 of 80). Only web addresses (http and https) open; file, script and mail addresses are refused.

### Never

- Encrypted scripts (`.rbe`, `.rbs`) cannot run, because their code is locked by the author. Rodeo refuses them by name and does not decode them.
- Compiled extensions and C extensions (`.so`, `.bundle`, `.dll`) cannot run, because they are machine code for one platform, not Ruby. Rodeo does not load them.
- Sockets, `win32ole` and `fiddle` are refused with a LoadError that names the library (checked). `net/http` fails because it needs `socket` (checked).
- Shelling out (`system`, backticks, `IO.popen`) does not run: the browser has no shell, and Rodeo runs no commands for a plug-in.
- Threads are not checked. Do not rely on them.
- Licence checks (`Sketchup::Licensing`, `get_extension_license`) are never answered for a plug-in. `Sketchup::Licensing` always says not licensed (checked). Rodeo never fakes a licence answer.

## Calls

Rodeo defines 1,055 of the API's 2,239 methods. The list by class is in [calls/sketchup.md](calls/sketchup.md), written from the code by `web/scripts/plugin-ledger.ts`.

The 20 largest classes:

| Family | Calls | In Rodeo |
|---|---:|---:|
| `Sketchup::Model` | 76 | 51 |
| `Layout::Style` | 68 | 0 |
| `Sketchup` | 63 | 51 |
| `Sketchup::Material` | 49 | 16 |
| `Sketchup::Page` | 48 | 17 |
| `Sketchup::View` | 47 | 42 |
| `Sketchup::ComponentDefinition` | 42 | 12 |
| `Sketchup::Entities` | 41 | 30 |
| `Geom::Vector3d` | 38 | 36 |
| `Layout::SketchUpModel` | 36 | 0 |
| `Sketchup::Group` | 34 | 21 |
| `Geom::Vector2d` | 33 | 16 |
| `UI::WebDialog` | 32 | 26 |
| `Geom::Point3d` | 31 | 30 |
| `Layout::AutoTextDefinition` | 31 | 0 |
| `Layout::Document` | 31 | 0 |
| `Sketchup::CRSLocation` | 31 | 0 |
| `UI` | 31 | 28 |
| `Layout::PageInfo` | 30 | 0 |
| `Sketchup::ComponentInstance` | 29 | 16 |

## Tested against

Checks in the repository run small extensions written for them (`web/src/features/cadplugins/ruby/*.check.ts`, about 2,400 assertions).

A census loads public extensions inside Rodeo's Ruby and has a robot press their menu items and toolbar buttons (`web/scripts/ruby-census.ts`; the extensions themselves are not in this repository). On 30 November 2026, over 80 public extensions (101 entry files):

| Measure | Count |
|---|---|
| Load with no error | 80 of 101 (79%) |
| Load with an error | 15 |
| Don't load | 6 |
| Add a menu item or a toolbar | 69 |
| Menu items and buttons pressed | 208 |
| Run to the end | 185, of which 136 change the drawing or show a window |
| Stop on an error | 23 |
| Never finish loading | 3 |

The robot answers every message box with OK or Yes, takes an input box's defaults, picks nothing and closes an HTML window as soon as it opens, so an extension that needs a real answer is counted as it ran with those. Five extensions need network sockets, which the Ruby build doesn't have. Nothing here compares a result with SketchUp's.

## Sharing

- [x] **Install from a file or by dropping it on the window**
- [x] **Listed in Plug-ins › Plug-ins from Other Programs, turned on and off, removed**
- [ ] **A plug-in library to browse and install from inside Rodeo** *Partly:* Plug-ins › Plug-in Library… lists open-source plug-ins and installs them from their GitHub repositories; anyone can install from a repository with Install from GitHub…; there is no way yet to submit, rate or update plug-ins.
