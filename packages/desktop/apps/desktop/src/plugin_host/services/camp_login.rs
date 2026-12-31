use opencode_plugin_runtime::secrets::{MAX_SECRET_BYTES, SecretValue};
use zeroize::Zeroizing;

pub enum Operation<'a> {
    Read,
    Save(&'a str),
    Remove,
}

pub fn perform(operation: Operation<'_>) -> Result<Option<SecretValue>, &'static str> {
    unsafe extern "C" {
        fn camp_login(op: i32, input: *const u8, len: usize, output: *mut u8, cap: usize) -> i32;
    }
    let (op, input) = match operation {
        Operation::Read => (0, ""),
        Operation::Save(value) if value.len() <= MAX_SECRET_BYTES => (1, value),
        Operation::Save(_) => return Err("Invalid Camp session"),
        Operation::Remove => (2, ""),
    };
    let mut output = Zeroizing::new([0u8; MAX_SECRET_BYTES]);
    let count = unsafe {
        camp_login(op, input.as_ptr(), input.len(), output.as_mut_ptr(), output.len())
    };
    if count == 0 {
        return Ok(None);
    }
    let data = output.get(..count as usize).ok_or("Camp login service unavailable")?;
    let value = std::str::from_utf8(data).map_err(|_| "Invalid Camp session")?;
    Ok(Some(SecretValue::new(value)))
}
