//! JPEG XR decoding for the browser, through the pure-Rust `jxr` crate (the
//! decoder Theia and hdrshot use), compiled to WebAssembly.
//!
//! No browser decodes JPEG XR, so the test page runs this module in a web
//! worker and draws the result on an HDR WebGPU canvas.
//!
//! The module exports a small C ABI rather than wasm-bindgen glue. The page
//! gets a buffer from [`alloc`], copies the file into it, calls [`decode`],
//! reads the [`DecodeResult`] record (seven 32-bit words in wasm32), copies
//! the pixels out, then calls [`free_result`] and [`dealloc`].
//!
//! Only float files are decoded. JPEG XR defines its half and full float
//! pixel formats as linear scRGB, where 1.0 is 80 nits; the NVIDIA app and
//! Windows save HDR captures that way. The pixels come out as RGBA half
//! floats with alpha 1, ready for an `rgba16float` texture. Values outside
//! 0 to 1, negative ones included, are kept: they are the HDR highlights and
//! the colors outside sRGB.

use half::f16;
use jxr::{
    AlphaMode, ChannelLayout, DecodeRequest, DecodedSamples, JxrView, PixelFormat, SampleFormat,
};

/// A decoded image: `width` × `height` pixels of RGBA half floats (IEEE bit
/// patterns), linear scRGB, row by row from the top.
pub struct Decoded {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u16>,
}

/// Decodes a float JPEG XR file to RGBA half floats in linear scRGB, turned
/// as the file's orientation says.
pub fn decode_scrgb(bytes: &[u8]) -> Result<Decoded, String> {
    let view = JxrView::parse(bytes).map_err(|error| error.to_string())?;
    let info = view.info();
    let layout = if matches!(info.alpha_mode, AlphaMode::None) {
        ChannelLayout::Rgb
    } else {
        ChannelLayout::Rgba
    };
    let channels = if layout == ChannelLayout::Rgb { 3 } else { 4 };
    // The decoder offers only layouts and sample types that match the file.
    let format = match info.primary.sample_format {
        SampleFormat::Float16 => PixelFormat::F16(layout),
        SampleFormat::Float32 => PixelFormat::F32(layout),
        other => {
            return Err(format!(
                "only float (scRGB) JPEG XR files are decoded here; this one stores {other:?} samples"
            ));
        }
    };
    let image = view
        .decoder()
        .decode_oriented(&DecodeRequest::new(format))
        .map_err(|error| error.to_string())?;
    let width = image.decoded_region.w;
    let height = image.decoded_region.h;
    let rgba = match image.samples {
        DecodedSamples::F16(values) => to_rgba(&values, channels, |value| value),
        DecodedSamples::F32(values) => {
            to_rgba(&values, channels, |value| f16::from_f32(value).to_bits())
        }
        _ => return Err("the decoder returned samples of another type".to_owned()),
    };
    let expected = u64::from(width) * u64::from(height) * 4;
    if rgba.len() as u64 != expected {
        return Err(format!(
            "the decoder returned {} values for {width} × {height} pixels",
            rgba.len() / 4
        ));
    }
    Ok(Decoded {
        width,
        height,
        rgba,
    })
}

/// Interleaved RGB or RGBA samples to RGBA half floats with alpha 1: the
/// page shows captures as opaque, and Game Bar's alpha is always opaque.
fn to_rgba<T: Copy>(values: &[T], channels: usize, convert: impl Fn(T) -> u16) -> Vec<u16> {
    let one = f16::ONE.to_bits();
    let mut rgba = Vec::with_capacity(values.len() / channels * 4);
    for pixel in values.chunks_exact(channels) {
        rgba.extend([convert(pixel[0]), convert(pixel[1]), convert(pixel[2]), one]);
    }
    rgba
}

/// What [`decode`] returns. In wasm32 every field is a 32-bit word.
#[repr(C)]
pub struct DecodeResult {
    /// 0 when the image was decoded; 1 when not, and `message` says why.
    pub status: u32,
    pub width: u32,
    pub height: u32,
    /// RGBA half floats, `values` of them.
    pub pixels: *const u16,
    pub values: u32,
    /// UTF-8 text, `message_len` bytes, empty when decoded.
    pub message: *const u8,
    pub message_len: u32,
}

/// The record and the buffers it points into, freed together.
#[repr(C)]
struct Owned {
    result: DecodeResult,
    pixels: Vec<u16>,
    message: String,
}

/// A zeroed buffer of `len` bytes for the page to copy a file into.
#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0_u8; len].into_boxed_slice()).cast::<u8>()
}

/// Frees a buffer from [`alloc`].
///
/// # Safety
///
/// `ptr` and `len` must be a pointer and length [`alloc`] returned, not yet freed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) });
}

/// Decodes the `len` bytes at `ptr`. The result stays valid until
/// [`free_result`] frees it.
///
/// # Safety
///
/// `ptr` must point to `len` readable bytes, such as a buffer from [`alloc`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn decode(ptr: *const u8, len: usize) -> *mut DecodeResult {
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    let (pixels, message, size) = match decode_scrgb(bytes) {
        Ok(decoded) => (
            decoded.rgba,
            String::new(),
            Some((decoded.width, decoded.height)),
        ),
        Err(message) => (Vec::new(), message, None),
    };
    let (width, height) = size.unwrap_or((0, 0));
    let mut owned = Box::new(Owned {
        result: DecodeResult {
            status: u32::from(size.is_none()),
            width,
            height,
            pixels: std::ptr::null(),
            values: u32::try_from(pixels.len()).unwrap_or(u32::MAX),
            message: std::ptr::null(),
            message_len: u32::try_from(message.len()).unwrap_or(u32::MAX),
        },
        pixels,
        message,
    });
    owned.result.pixels = owned.pixels.as_ptr();
    owned.result.message = owned.message.as_ptr();
    Box::into_raw(owned).cast::<DecodeResult>()
}

/// Frees a result from [`decode`] and its pixels.
///
/// # Safety
///
/// `result` must be a pointer [`decode`] returned, not yet freed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn free_result(result: *mut DecodeResult) {
    // `result` is the first field of a boxed `Owned`, which is repr(C).
    drop(unsafe { Box::from_raw(result.cast::<Owned>()) });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn garbage_is_an_error_not_a_panic() {
        let bytes = b"not a JPEG XR file at all";
        let result = unsafe { decode(bytes.as_ptr(), bytes.len()) };
        let record = unsafe { &*result };
        assert_eq!(record.status, 1);
        assert_eq!((record.width, record.height, record.values), (0, 0, 0));
        let message =
            unsafe { std::slice::from_raw_parts(record.message, record.message_len as usize) };
        let text = std::str::from_utf8(message).unwrap();
        assert_ne!(text, "");
        unsafe { free_result(result) };
    }

    #[test]
    fn alloc_and_dealloc_round_trip() {
        let ptr = alloc(16);
        let buffer = unsafe { std::slice::from_raw_parts(ptr, 16) };
        assert!(buffer.iter().all(|&byte| byte == 0));
        unsafe { dealloc(ptr, 16) };
    }
}
