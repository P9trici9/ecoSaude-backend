import express from 'express';
import fetch from 'node-fetch';
import cors from 'cors';
import dotenv from 'dotenv';


dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// ===== CONFIG INFLUX =====
const INFLUX_URL =
  'https://us-east-1-1.aws.cloud2.influxdata.com/api/v2/query';
const ORG = process.env.INFLUX_ORG;
const TOKEN = process.env.INFLUX_TOKEN;
const BUCKET = 'ecoSaude';

let confirmedFalls = new Set();

// ===== FUNÇÃO AUXILIAR: QUERY FLUX + PARSE CSV =====
async function queryInflux(measurement) {
  const fluxQuery = `
from(bucket: "${BUCKET}")
  |> range(start: -15m)
  |> filter(fn: (r) => r._measurement == "${measurement}")
  |> filter(fn: (r) => r._field == "value")
  |> last()
`;

  const response = await fetch(`${INFLUX_URL}?org=${ORG}`, {
    method: 'POST',
    headers: {
      Authorization: `Token ${TOKEN}`,
      'Content-Type': 'application/vnd.flux',
      Accept: 'text/csv',
    },
    body: fluxQuery,
  });

  const csv = await response.text();
  console.log(`📡 CSV (${measurement}):\n`, csv);

  // === PARSER CSV ROBUSTO ===
  const lines = csv.split('\n');
  let value = 0;

  for (const line of lines) {
    if (line.startsWith('#') || line.trim() === '') continue;

    const cols = line.split(',');
    // _value costuma ser a penúltima ou última coluna
    for (let i = cols.length - 1; i >= 0; i--) {
      const num = Number(cols[i]);
      if (!isNaN(num)) {
        value = num;
        break;
      }
    }
  }

  return value;
}
// ===== HISTÓRICO DE QUEDAS =====
async function queryFallHistory() {
  const fluxQuery = `
from(bucket: "${BUCKET}")
  |> range(start: -24h)
  |> filter(fn: (r) => r._measurement == "fall_detected")
  |> filter(fn: (r) => r._field == "value")
  |> difference(nonNegative: false)
  |> filter(fn: (r) => r._value == 1)
  |> sort(columns: ["_time"], desc: true)
`;

  const response = await fetch(`${INFLUX_URL}?org=${ORG}`, {
    method: 'POST',
    headers: {
      Authorization: `Token ${TOKEN}`,
      'Content-Type': 'application/vnd.flux',
      Accept: 'text/csv',
    },
    body: fluxQuery,
  });

  const csv = await response.text();
  const lines = csv.split('\n').filter(
    l => l && !l.startsWith('#')
  );

  if (lines.length < 2) return [];

  const header = lines[0].split(',');
  const timeIndex = header.indexOf('_time');

  const events = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const time = cols[timeIndex];
    if (time && !confirmedFalls.has(time)) {
  events.push({
    id: time,
    time,
    confirmed: false,
  });
}
    
  }

  return events;
}

// ===== ROTA PRINCIPAL =====
app.get('/api/health', async (req, res) => {
  try {
    const temperature = await queryInflux('temperature');
    const heartRate = await queryInflux('heart_rate');
    const spo2 = await queryInflux('spo2');
    const fall = await queryInflux('fall_detected');

    res.json({
      temperature,
      heartRate,
      spo2,
      fall,
    });
  } catch (err) {
    console.error('🔥 ERRO INFLUX REAL:', err);
    res.status(500).json({
      error: 'Erro ao consultar Influx',
      detail: err.message || err,
    });
  }
});

// ===== ROTA HISTÓRICO DE QUEDAS =====
app.get('/api/falls', async (req, res) => {
  try {
    const history = await queryFallHistory();
    res.json(history);
  } catch (err) {
    console.error('🔥 ERRO HISTÓRICO:', err);
    res.status(500).json({
      error: 'Erro ao buscar histórico de quedas',
    });
  }
});
app.post('/api/fall/confirm', (req, res) => {
  const { id } = req.body;

  if (!id) {
    return res.status(400).json({ error: 'ID inválido' });
  }

  confirmedFalls.add(id);

  console.log('✅ Queda confirmada:', id);

  res.json({ ok: true });
});

// ===== ROTA TESTE =====
app.get('/', (req, res) => {
  res.send('✅ Backend ecoSaúde rodando');
});

// ===== START =====
app.listen(3000, () => {
  console.log('🚀 Backend ecoSaúde rodando em http://localhost:3000');
});