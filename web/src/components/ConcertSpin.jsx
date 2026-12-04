// Sol üstte dönen 3 boyutlu konser adı (ör. AYIP PARTY)
// Grenli krom yüz, kalın kırmızı gövde, beat'e göre atan kırmızı parıltı, hızlı dönüş + kısa duruş.
// Arka yüzde de yazı düz okunur (ayna gibi ters görünmez).
const DEPTH = 14;

export default function ConcertSpin({ text, bpm }) {
  if (!text) return null;
  const label = text.split('·')[0].trim().toUpperCase();
  const beat = bpm ? Math.min(1.2, Math.max(0.3, 60 / bpm)) : 0.6;
  return (
    <div className="spin3d" role="img" aria-label={`Canlı kayıt: ${label}`} style={{ '--beat': `${beat}s` }}>
      <div className="spin3d-inner" aria-hidden="true">
        {Array.from({ length: DEPTH }, (_, i) => (
          <span
            key={i}
            className="spin3d-ext"
            style={{ transform: `translateZ(${-i * 1.1}px)`, '--k': i / (DEPTH - 1) }}
          >{label}</span>
        ))}
        <span className="spin3d-face front" style={{ transform: 'translateZ(0.6px)' }}>{label}</span>
        <span className="spin3d-face back" style={{ transform: `translateZ(${-(DEPTH - 1) * 1.1 - 0.6}px) rotateY(180deg)` }}>{label}</span>
      </div>
    </div>
  );
}
