export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

/** Errores esperados con código estable para el frontend. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code)
  }
}

export const handle = async (fn: () => Promise<Response>): Promise<Response> => {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof ApiError) return json({ error: e.code }, e.status)
    console.error('[api] error inesperado', e)
    return json({ error: 'server_error' }, 500)
  }
}
