/**
 * Recarga la app completa. Sirve para traer datos nuevos y también la versión más reciente del panel: instalado en la pantalla de
 * inicio no hay barra de dirección ni botón de recargar del navegador. Se mantiene la pantalla en la que estás (va en la dirección #/…).
 */
export const reloadApp = (): void => window.location.reload()
