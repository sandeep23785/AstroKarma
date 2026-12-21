import { getDriveToken } from './firebase'

/**
 * "Save to Drive", done in the browser (no backend).
 *
 * Uploads the chart's Word .doc into an "Astro Karma/charts" folder in the signed-in
 * user's Google Drive, replacing a file with the same name so re-saving updates it.
 * Uses the drive.file scope: the app can only see files and folders it created.
 */

const FILES_URL = 'https://www.googleapis.com/drive/v3/files'
const UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files'
const FOLDER_MIME = 'application/vnd.google-apps.folder'

async function gfetch(token: string, url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  })
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`
    try {
      const body = await res.json()
      if (body?.error?.message) detail = body.error.message
    } catch {
      /* non-JSON error body */
    }
    throw new Error(`Drive upload failed: ${detail}`)
  }
  return res
}

// Escape a value for a Drive search query string literal.
const q = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")

async function findOrCreateFolder(token: string, name: string, parent: string | null): Promise<string> {
  const query =
    `name='${q(name)}' and mimeType='${FOLDER_MIME}' and trashed=false` +
    (parent ? ` and '${parent}' in parents` : '')
  const r = await gfetch(token, `${FILES_URL}?${new URLSearchParams({ q: query, fields: 'files(id)' })}`)
  const files = ((await r.json()).files ?? []) as Array<{ id: string }>
  if (files.length) return files[0].id
  const meta: Record<string, unknown> = { name, mimeType: FOLDER_MIME }
  if (parent) meta.parents = [parent]
  const c = await gfetch(token, `${FILES_URL}?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(meta),
  })
  return (await c.json()).id as string
}

function b64ToBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64)
  const buf = new ArrayBuffer(bin.length)
  const view = new Uint8Array(buf)
  for (let i = 0; i < bin.length; i++) view[i] = bin.charCodeAt(i)
  return buf
}

export async function uploadToDrive(doc: {
  filename: string
  contentBase64: string
  mime: string
}): Promise<{ link: string | null }> {
  const token = await getDriveToken()
  const root = await findOrCreateFolder(token, 'Astro Karma', null)
  const folder = await findOrCreateFolder(token, 'charts', root)
  const bytes = b64ToBuffer(doc.contentBase64)

  const existingQ = `name='${q(doc.filename)}' and '${folder}' in parents and trashed=false`
  const r = await gfetch(token, `${FILES_URL}?${new URLSearchParams({ q: existingQ, fields: 'files(id)' })}`)
  const existing = ((await r.json()).files ?? []) as Array<{ id: string }>

  let data: { id?: string; webViewLink?: string }
  if (existing.length) {
    const up = await gfetch(
      token,
      `${UPLOAD_URL}/${existing[0].id}?uploadType=media&fields=id,webViewLink`,
      { method: 'PATCH', headers: { 'Content-Type': doc.mime }, body: new Blob([bytes], { type: doc.mime }) },
    )
    data = await up.json()
  } else {
    const form = new FormData()
    form.append(
      'metadata',
      new Blob([JSON.stringify({ name: doc.filename, parents: [folder] })], { type: 'application/json' }),
    )
    form.append('file', new Blob([bytes], { type: doc.mime }), doc.filename)
    const up = await gfetch(token, `${UPLOAD_URL}?uploadType=multipart&fields=id,webViewLink`, {
      method: 'POST',
      body: form,
    })
    data = await up.json()
  }
  return { link: data.webViewLink ?? null }
}
