//! Memory shared with the page, so that video frames reach the webview without being copied through a connection.
//! Only WebView2 (Windows) offers it: elsewhere `open` returns `None` and the frames travel over the local server.
use tauri::AppHandle;

#[cfg(windows)]
mod platform {
    use super::*;
    use std::sync::mpsc::channel;
    use std::time::Duration;
    use tauri::Manager;
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment12, ICoreWebView2SharedBuffer, ICoreWebView2_17, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE};
    use windows_core::{Interface, HSTRING};

    /// COM object of the main thread. Other threads only carry it around.
    struct Buffer(ICoreWebView2SharedBuffer);
    unsafe impl Send for Buffer {}

    impl Buffer {
        fn close(self) {
            unsafe {
                let _ = self.0.Close();
            }
        }
    }

    pub struct SharedMemory {
        app: AppHandle,
        buffer: Option<Buffer>,
        data: *mut u8,
        len: usize,
    }
    // The mapping stays valid until `Drop`, and `slot` leaves the choice of who uses each region to the caller.
    unsafe impl Send for SharedMemory {}
    unsafe impl Sync for SharedMemory {}

    fn create(webview: &tauri::webview::PlatformWebview, len: usize, data_json: &str) -> windows_core::Result<(Buffer, *mut u8)> {
        unsafe {
            let buffer = webview.environment().cast::<ICoreWebView2Environment12>()?.CreateSharedBuffer(len as u64)?;
            let mut data = std::ptr::null_mut();
            buffer.Buffer(&mut data)?;
            webview.controller().CoreWebView2()?.cast::<ICoreWebView2_17>()?.PostSharedBufferToScript(&buffer, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE, &HSTRING::from(data_json))?;
            Ok((Buffer(buffer), data))
        }
    }

    impl SharedMemory {
        /// Allocates `len` bytes and hands them to the page in a `sharedbufferreceived` event carrying `data_json`.
        pub fn open(app: &AppHandle, len: usize, data_json: String) -> Option<Self> {
            struct Created(Buffer, *mut u8);
            unsafe impl Send for Created {}
            let (tx, rx) = channel();
            app.get_webview_window("main")?
                .with_webview(move |webview| {
                    if let Ok((buffer, data)) = create(&webview, len, &data_json) {
                        let _ = tx.send(Created(buffer, data));
                    }
                })
                .ok()?;
            let Created(buffer, data) = rx.recv_timeout(Duration::from_secs(3)).ok()?;
            (!data.is_null()).then(|| Self { app: app.clone(), buffer: Some(buffer), data, len })
        }

        /// Region of the buffer.
        ///
        /// # Safety
        /// The page and the other threads must not touch this region while the slice is in use.
        #[allow(clippy::mut_from_ref)]
        pub unsafe fn slot(&self, offset: usize, len: usize) -> Option<&mut [u8]> {
            (offset.checked_add(len)? <= self.len).then(|| std::slice::from_raw_parts_mut(self.data.add(offset), len))
        }
    }

    impl Drop for SharedMemory {
        fn drop(&mut self) {
            if let Some(buffer) = self.buffer.take() {
                let _ = self.app.run_on_main_thread(move || buffer.close());
            }
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;
    pub struct SharedMemory;
    impl SharedMemory {
        pub fn open(_app: &AppHandle, _len: usize, _data_json: String) -> Option<Self> {
            None
        }
        /// # Safety
        /// Never returns a region on this platform.
        #[allow(clippy::mut_from_ref)]
        pub unsafe fn slot(&self, _offset: usize, _len: usize) -> Option<&mut [u8]> {
            None
        }
    }
}

pub use platform::SharedMemory;
