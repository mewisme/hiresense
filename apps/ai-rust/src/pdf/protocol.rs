//! Framing between the service and its PDF worker process: length-prefixed frames
//! `[u32 header_len][header JSON][u32 payload_len][payload bytes]`, little endian.
//! Only plain data crosses the boundary; a worker failure never carries a document.

use std::io::{self, Read, Write};

use serde::{Deserialize, Serialize};

use super::PdfDocumentError;
use crate::schemas::ImageSelection;

const MAX_HEADER_BYTES: u32 = 1024 * 1024;
const MAX_PAYLOAD_BYTES: u32 = 512 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Request {
    Probe,
    Validate,
    NativeText,
    ListImages {
        max_image_pixels: u64,
        max_document_pixels: u64,
    },
    RenderImage {
        page: u32,
        image_index: u32,
        max_image_pixels: u64,
        max_document_pixels: u64,
    },
    OcrImages {
        selection: ImageSelection,
        page_numbers: Option<Vec<u32>>,
        max_image_pixels: u64,
        max_document_pixels: u64,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Response {
    /// `value` is operation specific JSON; `payload` carries binary data (PNG frames).
    Ok {
        value: serde_json::Value,
    },
    Rejected {
        code: String,
        message: String,
        status: u16,
    },
    Failed,
}

impl From<PdfDocumentError> for Response {
    fn from(error: PdfDocumentError) -> Self {
        Response::Rejected { code: error.code, message: error.message, status: error.status }
    }
}

pub fn write_frame<W: Write>(out: &mut W, header: &impl Serialize, payload: &[u8]) -> io::Result<()> {
    let header = serde_json::to_vec(header).map_err(io::Error::other)?;
    out.write_all(&(header.len() as u32).to_le_bytes())?;
    out.write_all(&header)?;
    out.write_all(&(payload.len() as u32).to_le_bytes())?;
    out.write_all(payload)?;
    out.flush()
}

fn read_exact_len<R: Read>(input: &mut R, max: u32) -> io::Result<Vec<u8>> {
    let mut len = [0u8; 4];
    input.read_exact(&mut len)?;
    let len = u32::from_le_bytes(len);
    if len > max {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "frame too large"));
    }
    let mut buffer = vec![0u8; len as usize];
    input.read_exact(&mut buffer)?;
    Ok(buffer)
}

pub fn read_frame<R: Read, T: for<'de> Deserialize<'de>>(input: &mut R) -> io::Result<(T, Vec<u8>)> {
    let header = read_exact_len(input, MAX_HEADER_BYTES)?;
    let payload = read_exact_len(input, MAX_PAYLOAD_BYTES)?;
    let header = serde_json::from_slice(&header).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    Ok((header, payload))
}

/// Concatenates PNG frames as `[u32 page][u32 len][bytes]...` for `OcrImages`.
pub fn pack_pages(pages: &[(u32, Vec<u8>)]) -> Vec<u8> {
    let mut out = Vec::with_capacity(pages.iter().map(|(_, png)| png.len() + 8).sum());
    for (page, png) in pages {
        out.extend_from_slice(&page.to_le_bytes());
        out.extend_from_slice(&(png.len() as u32).to_le_bytes());
        out.extend_from_slice(png);
    }
    out
}

pub fn unpack_pages(mut bytes: &[u8]) -> Option<Vec<(u32, Vec<u8>)>> {
    let mut pages = Vec::new();
    while !bytes.is_empty() {
        if bytes.len() < 8 {
            return None;
        }
        let page = u32::from_le_bytes(bytes[0..4].try_into().ok()?);
        let len = u32::from_le_bytes(bytes[4..8].try_into().ok()?) as usize;
        let body = bytes.get(8..8 + len)?;
        pages.push((page, body.to_vec()));
        bytes = &bytes[8 + len..];
    }
    Some(pages)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_round_trip_header_and_payload() {
        let mut wire = Vec::new();
        write_frame(&mut wire, &Request::Validate, b"%PDF-data").unwrap();
        let (header, payload): (Request, _) = read_frame(&mut wire.as_slice()).unwrap();
        assert!(matches!(header, Request::Validate));
        assert_eq!(payload, b"%PDF-data");
    }

    #[test]
    fn oversized_frames_are_refused() {
        let mut wire = Vec::new();
        wire.extend_from_slice(&u32::MAX.to_le_bytes());
        assert!(read_frame::<_, Request>(&mut wire.as_slice()).is_err());
    }

    #[test]
    fn packed_pages_round_trip_and_truncation_is_detected() {
        let pages = vec![(1, vec![1, 2, 3]), (4, vec![])];
        let packed = pack_pages(&pages);
        assert_eq!(unpack_pages(&packed), Some(pages));
        assert_eq!(unpack_pages(&packed[..packed.len() - 1]), None);
    }
}
