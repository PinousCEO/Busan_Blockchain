// 저작용 환경의 @oai/artifact-tool로 공개 사업계획 발표를 PowerPoint로 내보낸다.
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Presentation, PresentationFile } from '@oai/artifact-tool';
import { listVentures, ventureView } from '../server/lib/ventures.js';
import { planPresentation, planMedia } from '../server/lib/plan-ir.js';
import { manwon, profitLabel } from '../shared/model.js';

const paper = '#F8F5EF', ink = '#202924', green = '#176453';
function text(slide, value, x, y, width, height, size, color = ink, bold = false) {
  const box = slide.shapes.add({ geometry: 'textbox', position: { left: x, top: y, width, height },
    fill: 'none', line: { fill: 'none', width: 0 } });
  box.text = String(value);
  box.text.typeface = 'Malgun Gothic';
  box.text.fontSize = size;
  box.text.color = color;
  box.text.bold = bold;
  box.text.autoFit = 'shrinkText';
  box.text.verticalAlignment = 'middle';
}
async function picture(slide, v, name) {
  const url = new URL('../server/examples/public-demo/media/gen/' + v.id + '/' + name, import.meta.url);
  if (!existsSync(url)) return;
  const bytes = await fs.readFile(url);
  const image = slide.images.add({ blob: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), fit: 'contain', alt: name.startsWith('space') ? '매장 배치 가안' : '후보지 지도' });
  image.position = { left: 628, top: 166, width: 592, height: 414 };
}

await fs.mkdir(planMedia, { recursive: true });
for (const venture of listVentures().filter(x => !x.irVersion && planPresentation(ventureView(x.id)))) {
  const v = ventureView(venture.id), ir = planPresentation(v);
  const ppt = Presentation.create({ slideSize: { width: 1280, height: 720 } });
  for (const scene of ir.scenes) {
    const s = ppt.slides.add(), narration = scene.beats.map(b => b.text);
    s.background.fill = paper;
    text(s, v.sigungu + '   /   투자설명회', 56, 30, 820, 40, 20, green, true);
    text(s, scene.title, 56, 79, 1160, 74, 46, ink, true);
    text(s, v.name, 56, 635, 1040, 54, 19);
    text(s, String(scene.no).padStart(2, '0'), 1154, 635, 70, 54, 20, green);
    s.speakerNotes.setText(narration.join('\n\n'));
    if (scene.chapter === 'site' || scene.chapter === 'space') {
      const id = scene.beats[0].cue.overlay.conceptId;
      await picture(s, v, id ? 'space-concept-' + id + '-iso.png' : 'cue-site.png');
      text(s, narration[0], 56, 185, 530, 340, 32);
    } else if (scene.chapter === 'alternatives') {
      const rows = ir.slides.alternatives.rows;
      const step = 448 / rows.length;
      rows.forEach((row, i) => {
        const y = 170 + i * step;
        text(s, row.name, 56, y, 510, step - 12, 28, green, true);
        text(s, row.tagline || row.type, 588, y, 625, step - 12, 25);
      });
    } else if (scene.chapter === 'budget' || scene.chapter === 'monthly') {
      const b = ir.slides.budget, m = ir.slides.monthly;
      const numbers = scene.chapter === 'budget'
        ? [['예상 설립비', manwon(b.setup)], ['초기 운영자금', manwon(b.opex)], ['예비비', manwon(b.reserve)]]
        : [['하루 결제 가정', m.visitors + '건'], ['손익분기 결제', m.bepVisitors == null ? '도달 불가' : m.bepVisitors + '건/일'], ['월 손익 가정', profitLabel(m.profit)]];
      numbers.forEach(([label, value], i) => {
        text(s, label, 56 + 394*i, 192, 380, 60, 25, green);
        text(s, value, 56 + 394*i, 261, 380, 94, 43, ink, true);
      });
      text(s, narration[0], 56, 392, 1150, 180, 29);
    } else {
      text(s, narration.join('\n\n'), 56, 178, 1132, 413, 33);
    }
  }
  const dest = new URL(ir.key + '.pptx', planMedia);
  const output = await PresentationFile.exportPptx(ppt);
  await output.save(fileURLToPath(dest));
  if (process.env.IR_PREVIEW_DIR && venture.id === 'v_f9ecf81b42f3') {
    for (const [i, slide] of ppt.slides.items.entries()) {
      const png = await ppt.export({ slide, format: 'png', scale: 0.6 });
      await fs.writeFile(process.env.IR_PREVIEW_DIR + '/ir-slide-' + i + '.png', Buffer.from(await png.arrayBuffer()));
    }
  }
  console.log(venture.id, ir.key);
}
