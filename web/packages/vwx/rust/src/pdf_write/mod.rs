//! PDF export's writer (the pdf package's write.ts: the drawing, its images and text, and the file), kept in this crate so
//! vwx.wasm can export a drawing it holds (held_doc.rs) in one call, with nothing gathered crossing in. The pdf crate
//! uses it from here (its lib.rs re-exports these modules), so pdf.wasm's operations 200 to 249 are unchanged.

pub mod gather;
pub mod pdf_build;
pub mod pdf_index;
pub mod pdf_parity;
pub mod pdf_text;
pub mod pdf_text_data;
pub mod pdf_text_gb;
pub mod util;
pub mod write;
pub mod write_draw;
pub mod write_image;
