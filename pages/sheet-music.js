import { NextSeo } from 'next-seo';
import { artistData, formatReleaseDate } from '@/lib/releases';

// Free sheet music of Kimmo's own pieces. Data comes from track.yaml `site:`
// blocks in the music-projects repo (tools/site-kimmoihanus/export.py), so a
// new score appears here and on the /music card without touching this page.

export async function getStaticProps() {
  const artist = artistData('kimmo-ihanus');
  return { props: { scores: (artist && artist.scores) || [] } };
}

const link = 'font-mono text-xs uppercase tracking-widest transition-colors music-stage-link';

// youtu.be/<id>, youtube.com/watch?v=<id> or /shorts/<id> -> the video id.
function youtubeId(url) {
  try {
    const u = new URL(url);
    if (u.hostname === 'youtu.be') return u.pathname.slice(1) || null;
    return u.searchParams.get('v') || u.pathname.split('/').filter(Boolean).pop() || null;
  } catch (e) {
    return null;
  }
}

function ScoreCard({ score }) {
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = !score.spotify_url && score.release_date && score.release_date > today;
  const videoId = score.youtube_url && youtubeId(score.youtube_url);
  return (
    <div className="rounded-lg border p-6 md:p-8" style={{ backgroundColor: '#0d0d0d', borderColor: '#262626' }}>
      <p className="font-mono text-xs uppercase tracking-widest mb-2" style={{ color: '#e8622c' }}>
        Solo piano
      </p>
      <h2 className="text-3xl font-black tracking-tight text-white mb-3">{score.title}</h2>
      {score.note && (
        <p className="mb-5" style={{ color: '#9ca3af' }}>
          {score.note}
        </p>
      )}
      {videoId && (
        <div
          className="mb-6 rounded overflow-hidden"
          style={{ position: 'relative', paddingBottom: '56.25%', height: 0 }}
        >
          <iframe
            title={`${score.title} (video)`}
            src={`https://www.youtube-nocookie.com/embed/${videoId}`}
            loading="lazy"
            frameBorder="0"
            allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' }}
          ></iframe>
        </div>
      )}
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
        <a href={score.pdf} target="_blank" rel="noopener" className={link}>
          {score.label} ↓
        </a>
        {score.midi && (
          <a href={score.midi} className={link}>
            MIDI ↓
          </a>
        )}
        {score.spotify_url && (
          <a href={score.spotify_url} target="_blank" rel="noopener noreferrer" className={link}>
            Spotify ↗
          </a>
        )}
        {score.youtube_url && (
          <a href={score.youtube_url} target="_blank" rel="noopener noreferrer" className={link}>
            YouTube ↗
          </a>
        )}
        {score.store_links?.musicnotes && (
          <a href={score.store_links.musicnotes} target="_blank" rel="noopener noreferrer" className={link}>
            Support: Musicnotes ↗
          </a>
        )}
        {score.store_links?.arrangeme && (
          <a href={score.store_links.arrangeme} target="_blank" rel="noopener noreferrer" className={link}>
            Support: Sheet Music Direct ↗
          </a>
        )}
        {score.demo_url && (
          <a href={score.demo_url} target="_blank" rel="noopener noreferrer" className={link}>
            Original demo ↗
          </a>
        )}
        {upcoming && (
          <span className="text-sm" style={{ color: '#9ca3af' }}>
            Spotify {formatReleaseDate(score.release_date)}
          </span>
        )}
      </div>
    </div>
  );
}

export default function SheetMusic({ scores }) {
  return (
    <div className="music-stage">
      <NextSeo
        title="Sheet music - Kimmo Ihanus"
        description="Free piano scores of Kimmo Ihanus's own pieces, with the recordings and the original demos they came from."
      />
      <div className="max-w-3xl mx-auto p-4 py-16">
        <div className="mb-12">
          <p className="font-mono text-xs uppercase tracking-widest mb-4" style={{ color: '#e8622c' }}>
            Kimmo Ihanus — Free to play
          </p>
          <h1 className="text-5xl md:text-6xl font-black tracking-tight text-white mb-6">Sheet music</h1>
          <p className="mb-4 max-w-2xl text-lg" style={{ color: '#d1d5db' }}>
            Scores of my own pieces. Download them, practise them, play them your way.
          </p>
          <p className="max-w-2xl" style={{ color: '#9ca3af' }}>
            Free for personal use and practice. If you record or perform one, I&apos;d love to hear it.
          </p>
        </div>
        <div className="space-y-6">
          {scores.map((score) => (
            <ScoreCard key={score.pdf} score={score} />
          ))}
        </div>
      </div>
    </div>
  );
}
