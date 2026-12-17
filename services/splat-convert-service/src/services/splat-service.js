import { readFile, writeFile } from '@playcanvas/splat-transform';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';

class NodeFileSystem {
  constructor(baseDir) { this.baseDir = baseDir || '.'; }
  read(filename) { return readFileSync(join(this.baseDir, filename)); }
  write(filename, data) {
    const p = join(this.baseDir, filename);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, data);
  }
}

function resolvePath(p) {
  return p.startsWith('/') || p.match(/^[A-Z]:/i) ? p : join(process.cwd(), p);
}

// PLY -> SOG
export async function plyToSog(inputPath, outputPath, options = {}) {
  const absIn = resolvePath(inputPath);
  const absOut = resolvePath(outputPath);
  const dt = await readFile({ filename: absIn, inputFormat: 'ply', options: {}, fileSystem: new NodeFileSystem(dirname(absIn)) });
  const outDir = dirname(absOut);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  await writeFile({
    filename: absOut, outputFormat: 'sog-bundle', dataTable: dt[0],
    options: { sh: options.sh || 3 }, fileSystem: new NodeFileSystem(outDir)
  });
  return { output: outputPath, format: 'sog', splats: dt[0].numRows };
}

// PLY -> GLB (KHR_gaussian_splatting)
export async function plyToGlb(inputPath, outputPath, options = {}) {
  const absIn = resolvePath(inputPath);
  const absOut = resolvePath(outputPath);
  const dt = await readFile({ filename: absIn, inputFormat: 'ply', options: {}, fileSystem: new NodeFileSystem(dirname(absIn)) });
  const outDir = dirname(absOut);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  await writeFile({
    filename: absOut, outputFormat: 'glb', dataTable: dt[0],
    options: { sh: options.sh || 3 }, fileSystem: new NodeFileSystem(outDir)
  });
  return { output: outputPath, format: 'glb', splats: dt[0].numRows };
}

// LOD (multi-level progressive)
export async function buildLod(inputPath, outputDir, levels = [0.5, 0.25, 0.1]) {
  const absIn = resolvePath(inputPath);
  const absDir = resolvePath(outputDir);
  const dt = await readFile({ filename: absIn, inputFormat: 'ply', options: {}, fileSystem: new NodeFileSystem(dirname(absIn)) });
  if (!existsSync(absDir)) mkdirSync(absDir, { recursive: true });
  const lodPath = join(absDir, 'lod-meta.json');
  await writeFile({
    filename: lodPath, outputFormat: 'lod', dataTable: dt[0],
    options: { lod: levels }, fileSystem: new NodeFileSystem(absDir)
  });
  return { output: join(outputDir, 'lod-meta.json'), format: 'lod', levels, splats: dt[0].numRows };
}

// Analyze PLY metadata
export async function analyzePly(inputPath) {
  const absIn = resolvePath(inputPath);
  const dt = await readFile({ filename: absIn, inputFormat: 'ply', options: {}, fileSystem: new NodeFileSystem(dirname(absIn)) });
  const cols = dt[0].columnNames;
  const shRest = cols.filter(c => c.startsWith('f_rest_'));
  return {
    splatCount: dt[0].numRows, byteSize: dt[0].byteLength,
    shBands: Math.round(shRest.length / 3) + 1, columns: cols.length
  };
}

// Auto-detect conversion based on extensions
export async function convert(inputPath, outputPath, options = {}) {
  const outLower = outputPath.toLowerCase();
  if (outLower.endsWith('.sog') || outLower.endsWith('.sog.zip')) return plyToSog(inputPath, outputPath, options);
  if (outLower.endsWith('.glb')) return plyToGlb(inputPath, outputPath, options);
  if (outLower.endsWith('lod-meta.json')) return buildLod(inputPath, dirname(outputPath), options.levels);
  if (outLower.endsWith('meta.json') || outLower.endsWith('.json')) return plyToMetaJson(inputPath, outputPath, options);
  throw new Error('Unsupported output format: ' + outputPath);
}

// PLY/SPZ/SOG -> meta.json + .webp streaming format
// splat-transform readFile 原生支持 ply/spz/sog/splat 等格式作为输入
export async function plyToMetaJson(inputPath, outputPath, options = {}) {
  const absIn = resolvePath(inputPath);
  const absOut = resolvePath(outputPath);
  const absDir = dirname(absOut);
  const inputFormat = extname(absIn).toLowerCase().slice(1);
  // ★ SOG 输入也走同一路径（splat-transform readFile 支持 sog 格式）
  const dt = await readFile({
    filename: absIn, inputFormat,
    options: {},
    fileSystem: new NodeFileSystem(dirname(absIn))
  });
  if (!existsSync(absDir)) mkdirSync(absDir, { recursive: true });
  await writeFile({
    filename: absOut, outputFormat: 'meta', dataTable: dt[0],
    options: { iters: options.iters || 1 }, fileSystem: new NodeFileSystem(absDir)
  });
  return { output: absOut, format: 'meta-json', splats: dt[0].numRows };
}
