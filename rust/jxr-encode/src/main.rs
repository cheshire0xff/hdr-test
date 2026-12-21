//! Writes a JPEG XR file from raw float RGB, for the test charts.
//!
//! ```text
//! jxr-encode <width> <height> <input.f32> <output.jxr> [--half]
//! ```
//!
//! The input holds `width` × `height` pixels of three little-endian 32-bit
//! floats, linear scRGB (1.0 is 80 nits), row by row from the top: what
//! numpy's `tofile` writes for a float32 array of shape (height, width, 3).
//! The output is coded losslessly as 32-bit float RGB, the format the NVIDIA
//! app saves HDR captures in, or with `--half` as half-float RGBA, the format
//! of Windows' own HDR captures.

use std::process::ExitCode;

use half::f16;
use jxr::{ChannelLayout, EncodeRequest, PixelFormat, SourceImage, SourceSamples};

const USAGE: &str = "usage: jxr-encode <width> <height> <input.f32> <output.jxr> [--half]";

/// The sample type the file stores.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Samples {
    /// 32-bit float RGB.
    Float,
    /// Half-float RGBA, alpha 1.
    Half,
}

fn main() -> ExitCode {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    match run(&arguments) {
        Ok(summary) => {
            println!("{summary}");
            ExitCode::SUCCESS
        }
        Err(message) => {
            eprintln!("jxr-encode: {message}");
            ExitCode::FAILURE
        }
    }
}

fn run(arguments: &[String]) -> Result<String, String> {
    let (width, height, input, output, samples) = match arguments {
        [width, height, input, output] => (width, height, input, output, Samples::Float),
        [width, height, input, output, flag] if flag == "--half" => {
            (width, height, input, output, Samples::Half)
        }
        _ => return Err(USAGE.to_owned()),
    };
    let width: u32 = width
        .parse()
        .map_err(|_| format!("bad width {width:?}\n{USAGE}"))?;
    let height: u32 = height
        .parse()
        .map_err(|_| format!("bad height {height:?}\n{USAGE}"))?;
    let bytes = std::fs::read(input).map_err(|error| format!("{input}: {error}"))?;
    let rgb = floats(&bytes, width, height)?;
    let encoded = encode(width, height, &rgb, samples)?;
    std::fs::write(output, &encoded).map_err(|error| format!("{output}: {error}"))?;
    Ok(format!(
        "{output}: {width}x{height} {samples:?}, {} bytes",
        encoded.len()
    ))
}

/// The input's floats, checked against the image size.
fn floats(bytes: &[u8], width: u32, height: u32) -> Result<Vec<f32>, String> {
    let expected = u64::from(width) * u64::from(height) * 3 * 4;
    if bytes.len() as u64 != expected {
        return Err(format!(
            "the input has {} bytes; {width}x{height} float RGB needs {expected}",
            bytes.len()
        ));
    }
    let (words, _) = bytes.as_chunks::<4>();
    Ok(words.iter().map(|&word| f32::from_le_bytes(word)).collect())
}

/// Codes float RGB losslessly as a JPEG XR file.
fn encode(width: u32, height: u32, rgb: &[f32], samples: Samples) -> Result<Vec<u8>, String> {
    let request = EncodeRequest::lossless();
    let encoded = match samples {
        Samples::Float => {
            let image = SourceImage::new(
                width,
                height,
                PixelFormat::F32(ChannelLayout::Rgb),
                SourceSamples::F32(rgb),
            )
            .map_err(|error| error.to_string())?;
            jxr::encode(&image, &request)
        }
        Samples::Half => {
            let one = f16::ONE.to_bits();
            let (pixels, _) = rgb.as_chunks::<3>();
            let rgba: Vec<u16> = pixels
                .iter()
                .flat_map(|&[r, g, b]| {
                    [
                        f16::from_f32(r).to_bits(),
                        f16::from_f32(g).to_bits(),
                        f16::from_f32(b).to_bits(),
                        one,
                    ]
                })
                .collect();
            let image = SourceImage::new(
                width,
                height,
                PixelFormat::F16(ChannelLayout::Rgba),
                SourceSamples::F16(&rgba),
            )
            .map_err(|error| error.to_string())?;
            jxr::encode(&image, &request)
        }
    };
    encoded.map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A small image with SDR and HDR values, a negative (wide gamut) one
    /// and a 10,000-nit one, which is 125 in scRGB.
    fn sample() -> (u32, u32, Vec<f32>) {
        let (width, height) = (5, 3);
        let rgb = (0..width * height * 3)
            .map(|index| match index % 7 {
                0 => 0.0,
                1 => 0.25,
                2 => 1.0,
                3 => 2.5375,
                4 => 12.5,
                5 => -0.0625,
                _ => 125.0,
            })
            .collect();
        (width, height, rgb)
    }

    #[test]
    fn float_round_trips_through_the_page_decoder() {
        let (width, height, rgb) = sample();
        let file = encode(width, height, &rgb, Samples::Float).unwrap();
        let decoded = jxr_wasm::decode_scrgb(&file).unwrap();
        assert_eq!((decoded.width, decoded.height), (width, height));
        let (pixels, _) = rgb.as_chunks::<3>();
        let (decoded_pixels, _) = decoded.rgba.as_chunks::<4>();
        assert_eq!(decoded_pixels.len(), pixels.len());
        for (pixel, rgba) in pixels.iter().zip(decoded_pixels) {
            for channel in 0..3 {
                let got = f16::from_bits(rgba[channel]).to_f32();
                let want = f16::from_f32(pixel[channel]).to_f32();
                assert!((got - want).abs() <= want.abs() * 1e-3, "{got} != {want}");
            }
            assert_eq!(rgba[3], f16::ONE.to_bits());
        }
    }

    #[test]
    fn half_round_trips_through_the_page_decoder() {
        let (width, height, rgb) = sample();
        let file = encode(width, height, &rgb, Samples::Half).unwrap();
        let decoded = jxr_wasm::decode_scrgb(&file).unwrap();
        let (pixels, _) = rgb.as_chunks::<3>();
        let want: Vec<u16> = pixels
            .iter()
            .flat_map(|&[r, g, b]| {
                [
                    f16::from_f32(r).to_bits(),
                    f16::from_f32(g).to_bits(),
                    f16::from_f32(b).to_bits(),
                    f16::ONE.to_bits(),
                ]
            })
            .collect();
        assert_eq!(decoded.rgba, want);
    }

    #[test]
    fn wrong_input_size_is_refused() {
        let error = floats(&[0; 12], 2, 1).unwrap_err();
        assert!(error.contains("needs 24"), "{error}");
    }
}
