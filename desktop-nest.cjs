'use strict';

// A small, local-only desktop policy. No input hooks, titles, or telemetry.
function normalizeNest(value) {
  if (!value || !['left', 'right', 'top', 'bottom'].includes(value.edge) ||
      typeof value.position !== 'number' || !Number.isFinite(value.position)) return null;
  const position = Math.round(Math.min(1, Math.max(0, value.position)) * 1000) / 1000;
  return { edge: value.edge, position };
}

function shouldShowPet(manualVisible, hideWhenFullscreen, foregroundFullscreen) {
  return manualVisible && !(hideWhenFullscreen && foregroundFullscreen);
}

function coversPrimaryMonitor(frame, monitor, tolerance = 2) {
  if (!frame || !monitor || (monitor.dwFlags & 1) === 0) return false;
  const b = monitor.rcMonitor;
  if (!b || b.right <= b.left || b.bottom <= b.top) return false;
  return frame.left <= b.left + tolerance && frame.top <= b.top + tolerance &&
    frame.right >= b.right - tolerance && frame.bottom >= b.bottom - tolerance;
}

function makeForegroundFullscreenProbe({ platform = process.platform, pid = process.pid, bind = () => require('koffi') } = {}) {
  if (platform !== 'win32') return null;
  const ffi = bind();
  const user32 = ffi.load('user32.dll');
  const dwm = ffi.load('dwmapi.dll');
  const Handle = ffi.pointer('ARIA_DESKTOP_HANDLE', ffi.opaque());
  const Rect = ffi.struct('ARIA_DESKTOP_RECT', { left:'int32_t', top:'int32_t', right:'int32_t', bottom:'int32_t' });
  const Monitor = ffi.struct('ARIA_DESKTOP_MONITORINFO', {
    cbSize:'uint32_t', rcMonitor:Rect, rcWork:Rect, dwFlags:'uint32_t',
  });
  const foreground = user32.func('__stdcall', 'GetForegroundWindow', Handle, []);
  const windowPid = user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32_t', [Handle, ffi.out(ffi.pointer('uint32_t'))]);
  const windowClass = user32.func('__stdcall', 'GetClassNameW', 'int', [Handle, ffi.out(ffi.pointer('uint16_t')), 'int']);
  const monitorOf = user32.func('__stdcall', 'MonitorFromWindow', Handle, [Handle, 'uint32_t']);
  const monitorInfo = user32.func('__stdcall', 'GetMonitorInfoW', 'int', [Handle, ffi.inout(ffi.pointer(Monitor))]);
  const windowRect = user32.func('__stdcall', 'GetWindowRect', 'int', [Handle, ffi.out(ffi.pointer(Rect))]);
  const zoomed = user32.func('__stdcall', 'IsZoomed', 'int', [Handle]);
  const style = user32.func('__stdcall', 'GetWindowLongPtrW', 'intptr_t', [Handle, 'int']);
  const visibleBounds = dwm.func('__stdcall', 'DwmGetWindowAttribute', 'int32_t', [Handle, 'uint32_t', ffi.out(ffi.pointer(Rect)), 'uint32_t']);
  const shellClasses = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd']);
  function checkHandle(handle) {
    if (!handle) return false;
    const processId = [0];
    if (!windowPid(handle, processId) || processId[0] === pid) return false;
    const cls = Buffer.alloc(128);
    const chars = windowClass(handle, cls, cls.length / 2);
    if (chars > 0 && shellClasses.has(cls.toString('utf16le', 0, chars * 2))) return false;
    // Maximized framed windows are not fullscreen, even with an auto-hidden taskbar.
    if (zoomed(handle) && (Number(style(handle, -16)) & 0x00c00000) === 0x00c00000) return false;
    const monitor = monitorOf(handle, 2);
    if (!monitor) return false;
    const info = { cbSize: ffi.sizeof(Monitor), rcMonitor: {}, rcWork: {}, dwFlags: 0 };
    if (!monitorInfo(monitor, info)) return false;
    const bounds = {};
    if (visibleBounds(handle, 9, bounds, ffi.sizeof(Rect)) !== 0 && !windowRect(handle, bounds)) return false;
    return coversPrimaryMonitor(bounds, info);
  }
  return Object.assign(() => checkHandle(foreground()), { checkHandle });
}
module.exports = { normalizeNest, shouldShowPet, coversPrimaryMonitor, makeForegroundFullscreenProbe };
