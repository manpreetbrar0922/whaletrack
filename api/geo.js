// Tells the page which country/region the visitor is in (Vercel adds the headers).
// Nothing is stored or logged. Never cached, because the answer is different per visitor.
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    country: String(req.headers['x-vercel-ip-country'] || ''),
    region: String(req.headers['x-vercel-ip-country-region'] || '')
  });
}
