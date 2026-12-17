import { Router } from 'express';
import { convert, analyzePly, plyToSog, plyToGlb, buildLod } from '../services/splat-service.js';

export const convertRouter = Router();

convertRouter.post('/auto', async (req, res) => {
  try {
    const { inputPath, outputPath, options } = req.body;
    if (!inputPath || !outputPath) return res.status(400).json({ error: 'inputPath and outputPath required' });
    const result = await convert(inputPath, outputPath, options || {});
    res.json(result);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

convertRouter.post('/ply-to-sog', async (req, res) => {
  try {
    const { inputPath, outputPath, sh } = req.body;
    if (!inputPath || !outputPath) return res.status(400).json({ error: 'inputPath and outputPath required' });
    const result = await plyToSog(inputPath, outputPath, { sh: sh || 3 });
    res.json(result);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

convertRouter.post('/ply-to-glb', async (req, res) => {
  try {
    const { inputPath, outputPath, sh } = req.body;
    if (!inputPath || !outputPath) return res.status(400).json({ error: 'inputPath and outputPath required' });
    const result = await plyToGlb(inputPath, outputPath, { sh: sh || 3 });
    res.json(result);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

convertRouter.post('/build-lod', async (req, res) => {
  try {
    const { inputPath, outputDir, levels } = req.body;
    if (!inputPath || !outputDir) return res.status(400).json({ error: 'inputPath and outputDir required' });
    const result = await buildLod(inputPath, outputDir, levels || [0.5, 0.25, 0.1]);
    res.json(result);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

convertRouter.post('/analyze', async (req, res) => {
  try {
    const { inputPath } = req.body;
    if (!inputPath) return res.status(400).json({ error: 'inputPath required' });
    const result = await analyzePly(inputPath);
    res.json(result);
  } catch (err) { res.status(500).json({ error: err.message }); }
});
