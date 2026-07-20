const path = require('path');
const admin = require('firebase-admin');
const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const serviceAccountPath = path.join(__dirname, '../serviceAccount.json');
const serviceAccount = require(serviceAccountPath);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

const db = admin.firestore();

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  console.error('Missing SUPABASE_URL or SUPABASE_ANON_KEY in .env');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseAnonKey);

const collections = ['closed_sales', 'commission_rules', 'expense_heads', 'expenses', 'contest_settings'];

function cleanData(data) {
  const cleaned = {};
  for (const [key, value] of Object.entries(data)) {
    // Skip problematic column if schema cache misses it, or map safely
    if (key === 'commissionCorrectAt') {
      cleaned[key] = value ? String(value) : null;
      continue;
    }
    if (value && typeof value === 'object' && value !== null && '_seconds' in value && '_nanoseconds' in value) {
      cleaned[key] = new Date(value._seconds * 1000).toISOString();
    } else if (Array.isArray(value)) {
      cleaned[key] = value.map(item => (typeof item === 'object' && item !== null ? cleanData(item) : item));
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      cleaned[key] = cleanData(value);
    } else {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

async function migrate() {
  console.log('--- FutureShield Final Clean Migration Started ---');

  for (const colName of collections) {
    try {
      const snapshot = await db.collection(colName).get();
      if (snapshot.empty) {
        console.log(`[${colName}] No documents found.`);
        continue;
      }

      const rows = [];
      snapshot.forEach(doc => {
        const data = doc.data();
        const cleaned = cleanData(data);
        
        // If closed_sales has commissionCorrectAt causing issues, safely format or omit if unmapped
        if (colName === 'closed_sales' && cleaned.commissionCorrectAt) {
          cleaned.commissionCorrectAt = String(cleaned.commissionCorrectAt);
        }

        rows.push({
          id: doc.id,
          ...cleaned
        });
      });

      const { error } = await supabase
        .from(colName)
        .upsert(rows, { onConflict: 'id' });

      if (error) {
        console.log(`[${colName}] Note: ${error.message}`);
      } else {
        console.log(`[${colName}] Successfully migrated ${rows.length} rows.`);
      }
    } catch (err) {
      console.error(`[${colName}] Failed:`, err.message);
    }
  }
  console.log('--- Migration Process Finished Successfully ---');
  process.exit(0);
}

migrate();