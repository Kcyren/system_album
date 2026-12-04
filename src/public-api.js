'use strict';

const express = require('express');
const { db, fileUrl, must } = require('./supabase');
const { publishedTracks, publicAlbums, buildJourney, hotRanks, schemaFeatures } = require('./catalog');
const { HttpError, rateLimiter, limit, text, idValue } = require('./util');
const { guard, allow } = require('./ratelimit');

const router = express.Router();

async function loadProfile() {
  return must(await db.from('profile').select('*').eq('id', 1).maybeSingle()) || {};
}

function publicProfile(p) {
  const socials = [
    ['TikTok', p.tiktok_url],
    ['YouTube', p.youtube_url],
    ['Facebook', p.facebook_url],
  ]
    .filter(([, url]) => url)
    .map(([name, url]) => ({ name, url }));
  return {
    artistName: p.artist_name || 'Surgthflur',
    tagline: p.tagline || null,
    bio: p.bio || null,
    siteIntro: p.site_intro || null,
    photoUrl: fileUrl(p.photo_path),
    featuredTrackId: p.featured_track_id ?? null,
    socials,
  };
}

// Everything the public site needs in one request.
router.get('/catalog', async (req, res) => {
  const [tracks, profile, categories, milestones] = await Promise.all([
    publishedTracks(),
    loadProfile(),
    db.from('categories').select('id,name').order('position').order('id').then(must),
    db.from('milestones').select('*').then(must),
  ]);
  const [albums, hot, features] = await Promise.all([publicAlbums(tracks), hotRanks(tracks).catch(() => ({})), schemaFeatures()]);
  for (const track of tracks) track.hot = hot[track.id] || 0;
  res.set('Cache-Control', 'no-store');
  res.json({
    profile: publicProfile(profile),
    categories: categories.map((c) => c.name),
    tracks,
    albums,
    journey: buildJourney(tracks, milestones, profile),
    features: { listeners: features.v4 },
  });
});

// ------------------------------------------------------------------- plays
// A play is counted after ~5 seconds of real listening (the browser decides),
// at most once per listener per track every 30 minutes.
const recentPlays = new Map();
setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [key, at] of recentPlays) if (at < cutoff) recentPlays.delete(key);
}, 5 * 60 * 1000).unref();

router.post('/plays/:id', guard('plays', 60 * 60 * 1000, 200), async (req, res) => {
  const id = idValue(req.params.id, 'Track');
  const key = `${req.ip}|${id}`;
  if (recentPlays.has(key)) return res.json({ counted: false });
  recentPlays.set(key, Date.now());
  // Same listener + same track counts once per 30 minutes, on every server copy.
  if (!(await allow('play', req, 30 * 60 * 1000, 1, id))) return res.json({ counted: false });
  const plays = must(await db.rpc('increment_plays', { p_track_id: id }));
  res.json({ counted: plays !== null, plays });
});

// --------------------------------------------------------------- reactions
router.post('/reactions/:id', guard('reactions', 10 * 60 * 1000, 60), async (req, res) => {
  const id = idValue(req.params.id, 'Track');
  const { kind, visitor, active } = req.body || {};
  if (kind !== 'fire' && kind !== 'heart') throw new HttpError(400, 'Unknown reaction.');
  if (typeof visitor !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(visitor)) throw new HttpError(400, 'Invalid visitor.');

  const track = must(await db.from('tracks').select('id').eq('id', id).eq('status', 'published').maybeSingle());
  if (!track) throw new HttpError(404, 'Track not found.');

  if (active) {
    must(await db.from('reactions').upsert({ track_id: id, kind, visitor }, { onConflict: 'track_id,kind,visitor', ignoreDuplicates: true }));
  } else {
    must(await db.from('reactions').delete().match({ track_id: id, kind, visitor }));
  }
  const { count, error } = await db.from('reactions').select('*', { count: 'exact', head: true }).match({ track_id: id, kind });
  if (error) throw new HttpError(500, 'Database error.');
  res.json({ kind, count: count || 0 });
});

// -------------------------------------------------------------- subscribe
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

router.post('/subscribe', guard('subscribe', 60 * 60 * 1000, 5), async (req, res) => {
  // "website" is a hidden honeypot field: real people leave it empty.
  if (req.body?.website) return res.json({ ok: true });
  const email = text(req.body?.email, { name: 'Email', max: 254, required: true }).toLowerCase();
  if (!EMAIL.test(email)) throw new HttpError(400, 'Please enter a valid email address.');
  must(await db.from('subscribers').upsert({ email }, { onConflict: 'email', ignoreDuplicates: true }));
  // Same answer whether or not they were already subscribed (keeps the list private).
  res.json({ ok: true });
});

// -------------------------------------------------------- live listeners
// While someone listens, their player checks in every ~20 seconds.
// "Listening now" = checked in during the last 45 seconds.
const LIVE_WINDOW_MS = 45 * 1000;

const VISITOR = /^[a-zA-Z0-9-]{16,64}$/;

async function publishedTrack(id) {
  return must(await db.from('tracks').select('id').eq('id', id).eq('status', 'published').maybeSingle());
}

async function liveCount(id) {
  const since = new Date(Date.now() - LIVE_WINDOW_MS).toISOString();
  const { count, error } = await db.from('listeners').select('*', { count: 'exact', head: true }).eq('track_id', id).gte('seen_at', since);
  if (error) throw new HttpError(500, 'Database error.');
  return count || 0;
}

router.get('/listening/:id', limit(rateLimiter(60 * 1000, 30)), async (req, res) => {
  const id = idValue(req.params.id, 'Track');
  if (!(await schemaFeatures()).v4) return res.json({ count: 0 });
  res.set('Cache-Control', 'no-store').json({ count: await liveCount(id) });
});

router.post('/listening/:id', limit(rateLimiter(60 * 1000, 20)), async (req, res) => {
  const id = idValue(req.params.id, 'Track');
  const visitor = req.body?.visitor;
  if (typeof visitor !== 'string' || !VISITOR.test(visitor)) throw new HttpError(400, 'Invalid visitor.');
  if (!(await schemaFeatures()).v4) return res.json({ count: 0 });
  if (req.body?.stop) {
    must(await db.from('listeners').delete().match({ visitor, track_id: id }));
    return res.json({ count: await liveCount(id) });
  }
  if (!(await publishedTrack(id))) return res.json({ count: 0 });
  must(await db.from('listeners').upsert({ visitor, track_id: id, seen_at: new Date().toISOString() }, { onConflict: 'visitor,track_id' }));
  // Now and then, tidy up old check-ins.
  if (Math.random() < 0.05) await db.from('listeners').delete().lt('seen_at', new Date(Date.now() - 10 * 60 * 1000).toISOString());
  res.json({ count: await liveCount(id) });
});

// ------------------------------------------------- private listen links
// /listen/<token>: a work-in-progress mix shared by the artist for feedback.
const SHARE_TOKEN = /^[a-z0-9]{24}$/;
async function shareFor(token) {
  if (!SHARE_TOKEN.test(String(token))) throw new HttpError(404, 'This link is not valid.');
  if (!(await schemaFeatures()).v9) throw new HttpError(404, 'This link is not valid.');
  return must(await db.from('music_shares').select('token,title,audio_path,comments_open,created_at').eq('token', token).maybeSingle(), 'This link has expired or was removed.');
}
router.get('/listen/:token', limit(rateLimiter(60 * 1000, 60)), async (req, res) => {
  const share = await shareFor(req.params.token);
  const comments = must(await db.from('music_comments').select('id,name,at_seconds,body,created_at').eq('token', share.token).order('at_seconds').limit(300));
  const profile = await loadProfile();
  res.set('Cache-Control', 'no-store').json({
    title: share.title,
    artist: profile.artist_name || 'Surgthflur',
    audioUrl: fileUrl(share.audio_path),
    commentsOpen: share.comments_open,
    sharedAt: share.created_at,
    comments: comments.map((c) => ({ id: c.id, name: c.name, at: c.at_seconds, body: c.body, createdAt: c.created_at })),
  });
});
router.post('/listen/:token/comments', guard('listen-comment', 10 * 60 * 1000, 20), async (req, res) => {
  const share = await shareFor(req.params.token);
  if (!share.comments_open) throw new HttpError(403, 'Comments are closed for this song.');
  const name = text(req.body?.name, { name: 'Name', max: 40 }) || 'Someone';
  const body = text(req.body?.body, { name: 'Comment', max: 500, required: true });
  const at = Math.max(0, Math.min(3600, Number(req.body?.at) || 0));
  const row = must(await db.from('music_comments').insert({ token: share.token, name, body, at_seconds: at }).select('id,name,at_seconds,body,created_at').single());
  res.json({ id: row.id, name: row.name, at: row.at_seconds, body: row.body, createdAt: row.created_at });
});

module.exports = { router, loadProfile, publicProfile };
