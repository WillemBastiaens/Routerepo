const photos = [...document.querySelectorAll('.photo')];
const viewer = document.querySelector('dialog');
const image = viewer.querySelector('img');
const [closeButton, previous, next] = viewer.querySelectorAll('button');
let current = 0;
function show(index) {
  current = (index + photos.length) % photos.length;
  image.src = photos[current].href;
  image.alt = photos[current].querySelector('img').alt;
  viewer.querySelector('span').textContent = (current + 1) + ' / ' + photos.length;
}
if (viewer.showModal) {
  photos.forEach((photo, index) => photo.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    show(index);
    viewer.showModal();
  }));
}
closeButton.onclick = () => viewer.close();
viewer.onclick = event => { if (event.target === viewer) viewer.close(); };
previous.onclick = () => show(current - 1);
next.onclick = () => show(current + 1);
viewer.onkeydown = event => {
  if (event.key === 'ArrowRight') next.click();
  if (event.key === 'ArrowLeft') previous.click();
};
let start;
image.ontouchstart = event => { start = event.touches.length === 1 ? event.touches[0] : null; };
image.ontouchend = event => {
  if (!start) return;
  const end = event.changedTouches[0];
  const dx = end.clientX - start.clientX;
  if (Math.abs(dx) > Math.max(50, Math.abs(end.clientY - start.clientY))) show(current + (dx < 0 ? 1 : -1));
  start = null;
};
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('arrive');
      observer.unobserve(entry.target);
    }
  });
  photos.slice(1).forEach(photo => observer.observe(photo));
}
