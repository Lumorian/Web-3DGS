import express from 'express';
import cors from 'cors';
import { convertRouter } from './routes/convert.js';
import { healthRouter } from './routes/health.js';

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Routes
app.use('/api/convert', convertRouter);
app.use('/api', healthRouter);

app.listen(PORT, () => {
  console.log(`[splat-service] running on http://localhost:${PORT}`);
});
