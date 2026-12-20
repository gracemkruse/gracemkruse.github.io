/*
 * Shared behavior for every project page (pairs with shared-styles.css).
 * Load it at the end of <body>:  <script src="/projects/shared.js"></script>
 *
 * 1. Title-block spacing: sets --title-block-height so content starts
 *    right under the fixed title block.
 * 2. Image lightbox: click an image to open it; ← / → to step through,
 *    Esc or click to close. Needs <div class="image-modal" id="imageModal">.
 * 3. Scroll reveal: adds .visible to sections, images and grid items.
 * 4. Confetti on award links (.subtitle.awards a).
 * 5. Accordions (.accordion-header) with subtle image parallax.
 */
(function () {
  const MOBILE = 768;

  // 1. Title-block spacing
  function updateTitleBlockHeight() {
    const titleBlock = document.querySelector('.title-block');
    if (titleBlock && window.innerWidth > MOBILE) {
      document.documentElement.style.setProperty('--title-block-height', titleBlock.offsetHeight + 'px');
    }
  }
  updateTitleBlockHeight();
  window.addEventListener('resize', updateTitleBlockHeight);
  window.addEventListener('load', updateTitleBlockHeight);

  // 2. Image lightbox
  const ZOOMABLE = [
    '.image-item img',
    '.section-images img',
    '.accordion-image-item img',
    '.room-image img',
    '.dont-item img',
    '.dont-item-expanded img',
    '.featured-image img',
    '.photo-grid img',
    'img.zoom'
  ].join(', ');

  const modal = document.getElementById('imageModal');
  if (modal) {
    const modalImg = modal.querySelector('img');
    const images = Array.from(document.querySelectorAll(ZOOMABLE));
    let current = -1;

    const showImage = (i) => {
      if (i < 0 || i >= images.length) return;
      current = i;
      modalImg.src = images[i].src;
      modalImg.alt = images[i].alt;
      modal.classList.add('active');
    };

    const closeModal = () => {
      modal.classList.remove('active');
      current = -1;
    };

    images.forEach((img, i) => img.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation(); // don't toggle an accordion behind the image
      showImage(i);
    }));
    modal.addEventListener('click', closeModal);

    document.addEventListener('keydown', (e) => {
      if (!modal.classList.contains('active')) return;
      if (e.key === 'Escape') closeModal();
      else if (e.key === 'ArrowRight') { e.preventDefault(); showImage((current + 1) % images.length); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); showImage((current - 1 + images.length) % images.length); }
    });
  }

  // 3. Scroll reveal
  const revealed = document.querySelectorAll('.content-section, .image-item, .text-section, .grid-item, .bottom-text');
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      entries.filter((entry) => entry.isIntersecting).forEach((entry, i) => {
        setTimeout(() => entry.target.classList.add('visible'), i * 60);
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.05 });
    revealed.forEach((el) => observer.observe(el));
  } else {
    revealed.forEach((el) => el.classList.add('visible'));
  }

  // 4. Confetti on award links
  const COLORS = ['#4169E1', '#0232A1', '#6B8DD6', '#1E3A8A'];
  const BURSTS = ['confetti1', 'confetti2', 'confetti3', 'confetti4', 'confetti5'];
  document.querySelectorAll('.subtitle.awards a').forEach((link) => {
    link.addEventListener('mouseenter', function () {
      for (let i = 0; i < 8; i++) {
        const particle = document.createElement('span');
        particle.className = 'confetti-particle';
        particle.style.backgroundColor = COLORS[Math.floor(Math.random() * COLORS.length)];
        particle.style.left = '50%';
        particle.style.top = '50%';
        particle.style.animation = `${BURSTS[Math.floor(Math.random() * BURSTS.length)]} 0.8s ease-out forwards`;
        particle.style.animationDelay = `${i * 0.05}s`;
        this.appendChild(particle);
        setTimeout(() => particle.remove(), 900 + i * 50);
      }
    });
  });

  // 5. Accordions
  const headers = document.querySelectorAll('.accordion-header');
  if (!headers.length) return;

  headers.forEach((header) => {
    header.addEventListener('click', () => {
      const section = header.parentElement;
      const opening = !section.classList.contains('active');
      section.classList.toggle('active');

      // Bring an opened section up under the title block, once it has
      // expanded far enough for the page to scroll there (0.4s transition)
      if (opening) {
        setTimeout(() => {
          const titleBlock = document.querySelector('.title-block');
          const offset = (titleBlock ? titleBlock.offsetHeight : 200) + 30;
          const top = section.getBoundingClientRect().top + window.pageYOffset - offset;
          window.scrollTo({ top, behavior: 'smooth' });
        }, 420);
      }
    });
  });

  // Subtle parallax on images in open sections (desktop only)
  if (window.innerWidth > MOBILE) {
    let ticking = false;

    const updateParallax = () => {
      const items = document.querySelectorAll('.accordion-section.active .accordion-image-item');
      const windowHeight = window.innerHeight;
      items.forEach((item, i) => {
        const img = item.querySelector('img');
        const rect = item.getBoundingClientRect();
        if (img && rect.top < windowHeight && rect.bottom > 0) {
          const progress = (windowHeight - rect.top) / (windowHeight + rect.height);
          const speed = 0.15 + i * 0.05;
          if (!img.matches(':hover')) {
            img.style.transform = `translateY(${(progress - 0.5) * 40 * speed}px)`;
          }
          item.classList.add('parallax-active');
        }
      });
      ticking = false;
    };

    window.addEventListener('scroll', () => {
      if (!ticking) {
        window.requestAnimationFrame(updateParallax);
        ticking = true;
      }
    });
    headers.forEach((header) => header.addEventListener('click', () => setTimeout(updateParallax, 450)));
    updateParallax();
  }
})();
