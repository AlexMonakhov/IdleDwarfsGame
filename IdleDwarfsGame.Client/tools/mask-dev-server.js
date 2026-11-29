// Ручки dev-сервера для редактора масок в лаборатории /dwarf-patterns (только npm run serve, в сборку не попадает).
//   GET  /__masks/file?sheet=имя[&ref=1]     — маска листа с диска (src/assets/sprite-masks) или эталон (tools/mask-refs)
//   POST /__masks/file?sheet=имя[&ref=1]     — тело: PNG всей маски (размер атласа); сохраняется WebP без потерь
//                                              в маску листа, с ref=1 — ещё и в эталон tools/mask-refs
//   GET  /__masks/refs                       — эталонные кадры масок 4 уровня: { лист синего: [кадры] } (tools/mask-refs/refs.json)
//   POST /__masks/refs?sheet=имя&frames=1,12 — записать кадры-эталоны листа (пусто — убрать лист из эталонов)
//   POST /__masks/rebuild?colors=blue,red    — пересборка масок 4 уровня (tools/sprite-masks-lvl4.js) в фоне
//   GET  /__masks/rebuild                    — { running, code, log } — ход пересборки
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const MASKS = path.join(ROOT, 'src', 'assets', 'sprite-masks');
const REFS = path.join(__dirname, 'mask-refs');
const SHEET = /^[a-z]+_[a-z]+_lvl\d+_[a-z]+_\d+$/;

const sheetOf = req => {
  const sheet = String(req.query.sheet || '');
  return SHEET.test(sheet) ? sheet : null;
};
const fileOf = (sheet, ref) => path.join(ref ? REFS : MASKS, `${sheet}.webp`);

const rebuild = { running: false, code: null, log: [] };
const REFS_JSON = path.join(REFS, 'refs.json');
const readRefs = () => (fs.existsSync(REFS_JSON) ? JSON.parse(fs.readFileSync(REFS_JSON, 'utf8')) : { dwarf_idle_lvl4_blue_1: [10] });

module.exports = function setupMaskRoutes(app) {
  // Метка ответов редактора: по ней лаборатория отличает свои ответы от 404 dev-сервера без этих ручек
  app.use('/__masks', (req, res, next) => { res.set('X-Mask-Editor', '1'); next(); });
  app.get('/__masks/file', (req, res) => {
    const sheet = sheetOf(req);
    if (!sheet) return res.status(400).send('bad sheet');
    const file = fileOf(sheet, req.query.ref === '1');
    if (!fs.existsSync(file)) return res.status(404).send('no mask');
    res.set('Cache-Control', 'no-store').type('image/webp').send(fs.readFileSync(file));
  });

  app.post('/__masks/file', (req, res) => {
    const sheet = sheetOf(req);
    if (!sheet) return res.status(400).send('bad sheet');
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      try {
        const png = Buffer.concat(chunks);
        if (png.length < 8 || png.readUInt32BE(0) !== 0x89504e47) return res.status(400).send('need png');
        const ffmpeg = require('ffmpeg-static');
        const targets = [fileOf(sheet, false)];
        if (req.query.ref === '1') { fs.mkdirSync(REFS, { recursive: true }); targets.push(fileOf(sheet, true)); }
        for (const target of targets) {
          execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'png_pipe', '-i', '-', '-c:v', 'libwebp', '-lossless', '1', '-compression_level', '6', '-frames:v', '1', target], { input: png, maxBuffer: 2 ** 30 });
        }
        res.json({ ok: true, saved: targets.map(t => path.relative(ROOT, t)) });
      } catch (e) {
        res.status(500).send(String(e.message || e));
      }
    });
  });

  app.get('/__masks/refs', (req, res) => res.set('Cache-Control', 'no-store').json(readRefs()));

  app.post('/__masks/refs', (req, res) => {
    const sheet = sheetOf(req);
    if (!sheet || !/_lvl4_blue_/.test(sheet)) return res.status(400).send('эталоны — только у листов синего 4 уровня');
    const frames = [...new Set(String(req.query.frames || '').split(',').filter(f => /^\d+$/.test(f)).map(Number))].sort((a, b) => a - b);
    const refs = readRefs();
    if (frames.length) refs[sheet] = frames;
    else delete refs[sheet];
    if (!refs.dwarf_idle_lvl4_blue_1?.length) return res.status(400).send('у синего idle должен остаться хотя бы один эталон');
    fs.mkdirSync(REFS, { recursive: true });
    fs.writeFileSync(REFS_JSON, `${JSON.stringify(refs, null, 2)}\n`);
    res.json(refs);
  });

  app.post('/__masks/rebuild', (req, res) => {
    if (rebuild.running) return res.status(409).json(rebuild);
    const colors = String(req.query.colors || '').split(',').filter(c => /^[a-z]+$/.test(c));
    rebuild.running = true;
    rebuild.code = null;
    rebuild.log = [];
    const env = { ...process.env };
    if (colors.length) env.COLORS = colors.join(',');
    const child = spawn(process.execPath, [path.join(__dirname, 'sprite-masks-lvl4.js')], { cwd: ROOT, env });
    const add = data => {
      for (const line of String(data).split('\n')) if (line.trim() && !line.includes('Truncating packet')) rebuild.log.push(line);
      if (rebuild.log.length > 400) rebuild.log.splice(0, rebuild.log.length - 400);
    };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    child.on('close', code => { rebuild.running = false; rebuild.code = code; });
    res.json(rebuild);
  });

  app.get('/__masks/rebuild', (req, res) => res.set('Cache-Control', 'no-store').json(rebuild));
};
