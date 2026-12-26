const fs = require('fs');
const p = 'src/main/services/metaService.ts';
let t = fs.readFileSync(p, 'utf8');
const replacements = [
  [
    "  const res = await fetch(${graphBaseUrl()}, {\n    method: 'POST',\n    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },\n    body\n  })",
    "  const res = await fetch(`${graphBaseUrl()}${pathname}`, {\n    method: 'POST',\n    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },\n    body\n  })"
  ],
  [
    "export async function graphPostForm<T = any>(pathname: string, form: FormData): Promise<T> {\n  const res = await fetch(${graphBaseUrl()}, { method: 'POST', body: form })",
    "export async function graphPostForm<T = any>(pathname: string, form: FormData): Promise<T> {\n  const res = await fetch(`${graphBaseUrl()}${pathname}`, { method: 'POST', body: form })"
  ],
  [
    "      Authorization: OAuth ,",
    "      Authorization: `OAuth ${params.accessToken}`,"
  ],
  [
    "  return graphPostForm<{ id: string; post_id?: string }>(//photos, form)",
    "  return graphPostForm<{ id: string; post_id?: string }>(`/${encodeURIComponent(params.pageId)}/photos`, form)"
  ],
  [
    "    payload[\u0007ttached_media[]] = JSON.stringify({ media_fbid: id })",
    "    payload[`attached_media[${idx}]`] = JSON.stringify({ media_fbid: id })"
  ],
  [
    "  return graphPost<{ id: string }>(//feed, payload)",
    "  return graphPost<{ id: string }>(`/${encodeURIComponent(params.pageId)}/feed`, payload)"
  ],
  [
    "  const start = await graphPost<{ video_id?: string; upload_url?: string }>(//video_reels, {",
    "  const start = await graphPost<{ video_id?: string; upload_url?: string }>(`/${encodeURIComponent(params.pageId)}/video_reels`, {"
  ],
  [
    "  const uploadUrl = start.upload_url || https://rupload.facebook.com/video-upload/v20.0/",
    "  const uploadUrl = start.upload_url || `https://rupload.facebook.com/video-upload/v20.0/${start.video_id}`"
  ],
  [
    "  const finish = await graphPost<{ success?: boolean; post_id?: string; id?: string }>(//video_reels, {",
    "  const finish = await graphPost<{ success?: boolean; post_id?: string; id?: string }>(`/${encodeURIComponent(params.pageId)}/video_reels`, {"
  ]
];
for (const [a,b] of replacements) {
  if (!t.includes(a)) {
    console.error('missing', a.slice(0,60));
  } else {
    t = t.replace(a,b);
  }
}
fs.writeFileSync(p,t);
console.log('ok');
