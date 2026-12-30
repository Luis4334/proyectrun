// Genera un PDF de plan mensual de ejemplo (formato tipo Coach Luis) para
// probar el importador: texto simple, una fuente Helvetica, varias páginas.
const fs = require('fs');
const path = require('path');

const ESC = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

// latin1-safe: los acentos comunes de WinAnsi van directos
const pages = [
  [
    'METARUNNERS BY COACH LUIS - PLAN MENSUAL DE MARZO',
    'Grupo: Intermedio 10K    Mes: Marzo 2026',
    '',
    'SEMANA 1 (2 - 8 de marzo)',
    'Lunes: Rodaje suave 40 min - ritmo comodo Z1-Z2',
    'Miercoles: Series 6x800m ritmo 10K (4:30/km), rec 90s trote',
    'Viernes: Rodaje 45 min + 4 progresiones de 80m',
    'Domingo: Tirada larga 12 km ritmo 5:30-5:50/km',
  ],
  [
    'SEMANA 2 (9 - 15 de marzo)',
    'Lunes: Descanso o 30 min muy suaves',
    'Miercoles: Tempo 3x2000m ritmo umbral (4:45/km), rec 2 min',
    'Jueves: Fuerza en gimnasio 40 min + core',
    'Viernes: Rodaje 40 min facil',
    'Domingo: Tirada larga 14 km con ultimos 3 km progresivos',
  ],
  [
    'SEMANA 3 (16 - 22 de marzo)',
    'Lunes: Rodaje suave 40 min',
    'Miercoles: Fartlek 10x1 min fuerte / 1 min suave',
    'Viernes: Rodaje 45 min',
    'Sabado: Cuestas 8x200m rec bajando andando',
    'Domingo: Tirada larga 16 km ritmo 5:20-5:40/km',
  ],
  [
    'SEMANA 4 (23 - 29 de marzo) - SEMANA DE DESCARGA',
    'Lunes: Descanso total',
    'Miercoles: Series 5x400m ritmo 5K (4:10/km), rec 2 min',
    'Viernes: Rodaje 30 min regenerativo',
    'Domingo: Tirada 10 km suave + tecnica de carrera',
    '',
    'NOTAS DEL COACH:',
    '- Hidratarse bien en las tiradas largas.',
    '- Si un dia te sientes mal, cambia la sesion por 30 min suaves.',
    '- Controlar la frecuencia cardiaca: no pasar de Z3 en rodajes.',
  ],
];

function pageStream(lines) {
  const ops = ['BT', '/F1 11 Tf', '50 780 Td', '14 TL'];
  for (const line of lines) {
    ops.push(`(${ESC(line)}) Tj`, 'T*');
  }
  ops.push('ET');
  return ops.join('\n');
}

const objects = [];
// 1 catalog, 2 pages, 3 font; pages start at 4, each page+stream pair
const n = pages.length;
objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
objects[1] = `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`;
objects[2] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
pages.forEach((lines, i) => {
  const stream = pageStream(lines);
  objects[3 + i * 2] =
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ` +
    `/Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
  objects[4 + i * 2] =
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`;
});

let out = '%PDF-1.4\n';
const offsets = [];
objects.forEach((body, i) => {
  offsets.push(Buffer.byteLength(out, 'latin1'));
  out += `${i + 1} 0 obj\n${body}\nendobj\n`;
});
const xref = Buffer.byteLength(out, 'latin1');
out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
for (const off of offsets) {
  out += `${String(off).padStart(10, '0')} 00000 n \n`;
}
out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

const dest = path.join(__dirname, '..', 'plan-mensual-ejemplo.pdf');
fs.writeFileSync(dest, Buffer.from(out, 'latin1'));
console.log('written', dest, fs.statSync(dest).size, 'bytes');
