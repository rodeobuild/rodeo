//! ifcGuid (write.ts): an IFC GlobalId, 22 characters, from a UUID's 32 hex digits, or from the 16 random bytes the caller
//! gives when the UUID has none. The pure step draws no random numbers of its own: the bytes come in from the gathering.

const B64: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

/// The GlobalId of `uuid` (its hex digits, when there are 32), else of `bytes` (16 random bytes, as hex).
pub fn ifc_guid(uuid: Option<&str>, bytes: &[u8]) -> String {
    let hex: String = uuid.unwrap_or("").chars().filter(|c| c.is_ascii_hexdigit()).collect();
    let mut n = if hex.len() == 32 {
        u128::from_str_radix(&hex, 16).unwrap_or(0)
    } else if let Ok(b16) = <[u8; 16]>::try_from(bytes) {
        // the bytes' hex digits read as one number: the bytes big-endian (no text made for each GUID)
        u128::from_be_bytes(b16)
    } else {
        let hex: String = bytes.iter().map(|b| format!("{:02x}", b)).collect();
        u128::from_str_radix(&hex, 16).unwrap_or(0)
    };
    let mut digits = [b'0'; 22];
    for i in (0..22).rev() {
        digits[i] = B64[(n & 63) as usize];
        n >>= 6;
    }
    String::from_utf8(digits.to_vec()).unwrap_or_default()
}
