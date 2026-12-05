import { useEffect, useRef } from 'react';

// Sitenin en altında, tam ekran 3D Tuzak Radio logosu.
// SVG logo (public/logo.svg) derinlik verilip üç boyuta çıkarılır. Mat yüzey, yumuşak ışık.
// Masaüstünde imleci hafifçe takip eder; dokunmatikte kendi kendine yavaşça salınır.
// three.js sadece bu bölüme yaklaşınca yüklenir; görünmezken çizim durur.

export default function Logo3D({ children }) {
  const kutu = useRef(null);
  const tuval = useRef(null);

  useEffect(() => {
    const el = kutu.current;
    let iptal = false;
    let temizle = () => {};

    const yukle = async () => {
      const [THREE, { SVGLoader }, { RoomEnvironment }] = await Promise.all([
        import('three'),
        import('three/examples/jsm/loaders/SVGLoader.js'),
        import('three/examples/jsm/environments/RoomEnvironment.js'),
      ]);
      const svgMetin = await fetch('/logo.svg').then((r) => r.text());
      if (iptal) return;

      const sakin = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const dokunmatik = window.matchMedia('(hover: none)').matches;

      const renderer = new THREE.WebGLRenderer({ canvas: tuval.current, antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.0;

      const scene = new THREE.Scene();
      const pmrem = new THREE.PMREMGenerator(renderer);
      const ortam = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = ortam;
      scene.environmentIntensity = 0.55;

      const camera = new THREE.PerspectiveCamera(24, 1, 1, 10000);

      // Logo: "tuzak" siyah, "radio™" logodaki gri. İkisi de mat, hafif pürüzlü.
      const veri = new SVGLoader().parse(svgMetin);
      const siyah = new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.5, metalness: 0, clearcoat: 0.12, clearcoatRoughness: 0.7 });
      const gri = new THREE.MeshPhysicalMaterial({ color: 0xa9a9a7, roughness: 0.55, metalness: 0, clearcoat: 0.1, clearcoatRoughness: 0.7 });
      const logo = new THREE.Group();
      const ayar = { depth: 34, bevelEnabled: true, bevelThickness: 3, bevelSize: 2.2, bevelSegments: 4, curveSegments: 14 };
      for (const p of veri.paths) {
        // Rengi SVG'deki sınıftan değil konumdan ayırt et: "radio" x≈630'dan sonra başlar
        const shapes = SVGLoader.createShapes(p);
        for (const s of shapes) {
          const g = new THREE.ExtrudeGeometry(s, ayar);
          g.computeBoundingBox();
          const mesh = new THREE.Mesh(g, g.boundingBox.min.x > 620 ? gri : siyah);
          logo.add(mesh);
        }
      }
      // SVG'de y aşağı doğru; çevir ve ortala
      logo.scale.set(1, -1, 1);
      const kap = new THREE.Box3().setFromObject(logo);
      const merkez = kap.getCenter(new THREE.Vector3());
      const boy = kap.getSize(new THREE.Vector3());
      logo.position.set(-merkez.x, -merkez.y, -merkez.z);
      const pivot = new THREE.Group();
      pivot.add(logo);
      scene.add(pivot);

      // Yumuşak ışık: üstten geniş, yandan ince bir kenar
      scene.add(new THREE.HemisphereLight(0xffffff, 0xe9e9e7, 0.5));
      const ana = new THREE.DirectionalLight(0xffffff, 1.1);
      ana.position.set(-400, 700, 900);
      scene.add(ana);
      const kenar = new THREE.DirectionalLight(0xffffff, 0.6);
      kenar.position.set(900, -200, 300);
      scene.add(kenar);

      const boyutla = () => {
        const w = el.clientWidth, h = el.clientHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        // Logo ekran genişliğinin ~%86'sını kaplasın (dar ekranda biraz daha fazla)
        const oran = w < 700 ? 0.94 : 0.86;
        const yarim = (boy.x / oran) / 2 / camera.aspect;
        camera.position.set(0, 0, yarim / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
        camera.near = camera.position.z / 10; camera.far = camera.position.z * 10;
        camera.updateProjectionMatrix();
      };
      boyutla();
      const ro = new ResizeObserver(boyutla);
      ro.observe(el);

      // İmleç: tüm pencere boyunca, -1..1
      const hedef = { x: 0, y: 0 };
      const imlec = (e) => {
        hedef.x = (e.clientX / window.innerWidth) * 2 - 1;
        hedef.y = (e.clientY / window.innerHeight) * 2 - 1;
      };
      if (!dokunmatik) window.addEventListener('pointermove', imlec, { passive: true });

      let gorunur = false, raf = 0;
      const saat = new THREE.Clock();
      const ciz = () => {
        raf = 0;
        if (!gorunur) return;
        const t = saat.getElapsedTime();
        let ry, rx;
        if (sakin) { ry = -0.12; rx = 0.06; }
        else if (dokunmatik) { ry = Math.sin(t * 0.35) * 0.22; rx = Math.sin(t * 0.27 + 1) * 0.08; }
        else { ry = hedef.x * 0.32; rx = hedef.y * 0.16; }
        // yumuşak takip
        pivot.rotation.y += (ry - pivot.rotation.y) * 0.05;
        pivot.rotation.x += (rx - pivot.rotation.x) * 0.05;
        renderer.render(scene, camera);
        if (!sakin) raf = requestAnimationFrame(ciz);
      };
      const io = new IntersectionObserver(([g]) => {
        gorunur = g.isIntersecting;
        if (gorunur && !raf) raf = requestAnimationFrame(ciz);
      });
      io.observe(el);
      el.classList.add('hazir');

      temizle = () => {
        io.disconnect(); ro.disconnect();
        window.removeEventListener('pointermove', imlec);
        cancelAnimationFrame(raf);
        logo.traverse((o) => o.geometry && o.geometry.dispose());
        siyah.dispose(); gri.dispose(); ortam.dispose(); pmrem.dispose();
        renderer.dispose();
      };
    };

    // Bölüme yaklaşınca yükle
    const on = new IntersectionObserver(([g]) => {
      if (!g.isIntersecting) return;
      on.disconnect();
      yukle().catch(() => { /* WebGL yoksa bölüm boş kalır, yazılar yine görünür */ });
    }, { rootMargin: '800px 0px' });
    on.observe(el);
    return () => { iptal = true; on.disconnect(); temizle(); };
  }, []);

  return (
    <section className="son" ref={kutu} aria-label="Tuzak Radio">
      <canvas ref={tuval} className="son-tuval" aria-hidden="true" />
      {children}
    </section>
  );
}
