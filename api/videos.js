// Récupère les vidéos de la chaîne YouTube Deff 7 Records.
// - Avec YOUTUBE_API_KEY : TOUTES les vidéos (API YouTube Data v3, playlist "uploads").
// - Sans clé : repli sur le flux RSS public (15 dernières vidéos seulement).
const CHANNEL_ID = process.env.YT_CHANNEL_ID || 'UCxdiQXwluVgjl71LVJcdI2w';
const UPLOADS = 'UU' + CHANNEL_ID.slice(2);

function parseDuration(iso) {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  if (!m) return 0;
  return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
}

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('YouTube API ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return r.json();
}

async function viaApi(key) {
  const items = [];
  let pageToken = '';
  for (let i = 0; i < 20; i++) { // 20 pages x 50 = 1000 vidéos max
    const url = 'https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=50'
      + '&playlistId=' + UPLOADS + '&key=' + key + (pageToken ? '&pageToken=' + pageToken : '');
    const data = await getJson(url);
    items.push(...(data.items || []));
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }
  const valid = items.filter(it => it.snippet && !/^(Private|Deleted) video$/i.test(it.snippet.title));
  const details = {};
  for (let i = 0; i < valid.length; i += 50) {
    const ids = valid.slice(i, i + 50).map(it => it.contentDetails.videoId).join(',');
    const data = await getJson('https://www.googleapis.com/youtube/v3/videos?part=contentDetails,statistics&id=' + ids + '&key=' + key);
    (data.items || []).forEach(v => { details[v.id] = v; });
  }
  return valid
    .filter(it => details[it.contentDetails.videoId])
    .map(it => {
      const id = it.contentDetails.videoId;
      const d = details[id];
      const seconds = parseDuration(d.contentDetails.duration);
      return {
        id,
        title: it.snippet.title,
        publishedAt: it.contentDetails.videoPublishedAt || it.snippet.publishedAt,
        views: Number(d.statistics && d.statistics.viewCount) || 0,
        seconds,
        isShort: seconds > 0 && seconds <= 60
      };
    });
}

function decode(s) {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

async function viaRss() {
  const r = await fetch('https://www.youtube.com/feeds/videos.xml?channel_id=' + CHANNEL_ID);
  if (!r.ok) throw new Error('RSS ' + r.status);
  const xml = await r.text();
  const entries = xml.split('<entry>').slice(1);
  return entries.map(e => {
    const get = re => (re.exec(e) || [])[1] || '';
    return {
      id: get(/<yt:videoId>([^<]+)</),
      title: decode(get(/<title>([^<]*)</)),
      publishedAt: get(/<published>([^<]+)</),
      views: Number(get(/<media:statistics views="(\d+)"/)) || 0,
      seconds: 0,
      isShort: /\/shorts\//.test(get(/<link rel="alternate" href="([^"]+)"/))
    };
  }).filter(v => v.id);
}

module.exports = async (req, res) => {
  const key = process.env.YOUTUBE_API_KEY;
  let source = key ? 'api' : 'rss';
  let videos;
  try {
    videos = key ? await viaApi(key) : await viaRss();
  } catch (err) {
    console.error(err.message);
    if (!key) return send(res, 502, { error: 'Impossible de lire YouTube' });
    try { videos = await viaRss(); source = 'rss'; }
    catch (e2) { return send(res, 502, { error: 'Impossible de lire YouTube' }); }
  }
  videos.sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
  return send(res, 200, { source, count: videos.length, videos });
};

function send(res, status, body) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', status === 200 ? 'public, max-age=300, s-maxage=1800' : 'no-store');
  res.status(status).send(JSON.stringify(body));
}
