/**
 * Whether the window is drawn by the processor: no graphics card, or the browser's hardware acceleration is off. Then a
 * frosted sheet is drawn anew whole at every step of a mark on it, three quarters of a core for an open task, so there
 * it is solid (index.css, data-no-gpu). Asked once the page is quiet:
 * the first WebGL context may take the browser most of a second.
 */
export function markNoGpu() {
  const ask = () => {
    const gl = document.createElement('canvas').getContext('webgl')
    const name = gl && String(gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER))
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    document.documentElement.toggleAttribute('data-no-gpu', !name || /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name))
  }
  if ('requestIdleCallback' in window) requestIdleCallback(ask, { timeout: 5000 }); else setTimeout(ask, 2000)
}
