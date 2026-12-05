// Click-to-play YouTube: swap the thumbnail button for the real player.
document.addEventListener('click', function (ev) {
  var btn = ev.target.closest('.yt-play');
  if (!btn) return;
  var f = document.createElement('iframe');
  f.src = 'https://www.youtube-nocookie.com/embed/' + btn.dataset.yt + '?autoplay=1';
  f.title = btn.getAttribute('aria-label') || 'YouTube video';
  f.allow = 'autoplay; encrypted-media; picture-in-picture';
  f.allowFullscreen = true;
  btn.replaceWith(f);
});
