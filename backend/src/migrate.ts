import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { Client } from 'pg';

dotenv.config({ path: path.resolve(__dirname, '../.env') });

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is missing in backend/.env');
  }

  const isLocal =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1');
  const cleanUrl = connectionString.replace(/[?&]sslmode=[^&]+/i, '');
  const sslOption = isLocal ? false : { rejectUnauthorized: false };

  if (isLocal) {
    const parsed = new URL(cleanUrl);
    const targetDb = parsed.pathname.replace(/^\//, '') || 'stream_app';
    parsed.pathname = '/postgres';
    const admin = new Client({
      connectionString: parsed.toString(),
      ssl: sslOption,
    });
    await admin.connect();
    const exists = await admin.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [targetDb],
    );
    if (exists.rowCount === 0) {
      await admin.query(`CREATE DATABASE "${targetDb}"`);
      console.log(`Created database ${targetDb}`);
    }
    await admin.end();
  }

  const sqlPath = path.resolve(__dirname, '../supabase/schema.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  const client = new Client({
    connectionString: cleanUrl,
    ssl: sslOption,
  });

  await client.connect();
  try {
    if (isLocal) {
      await client.query('CREATE SCHEMA IF NOT EXISTS auth;');
      await client.query(
        'CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY, email text UNIQUE, created_at timestamptz DEFAULT now());',
      );
      await client.query(
        'CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;',
      );
    }

    await client.query(sql);
    const res = await client.query<{ table_name: string }>(
      `select table_name from information_schema.tables
       where table_schema = 'public'
       and table_name in ('allowed_users', 'youtube_connections', 'stream_sessions')
       order by table_name`,
    );
    console.log(
      'Created/verified tables:',
      res.rows.map(r => r.table_name),
    );
  } finally {
    await client.end();
  }
}

main().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});
