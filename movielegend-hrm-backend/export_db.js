const { PrismaClient } = require('@prisma/client');
const fs = require('fs');
const path = require('path');

const prisma = new PrismaClient();

function getFormattedTimestamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const yyyy = now.getFullYear();
  const mm = pad(now.getMonth() + 1);
  const dd = pad(now.getDate());
  const hh = pad(now.getHours());
  const mi = pad(now.getMinutes());
  const ss = pad(now.getSeconds());
  return `${yyyy}-${mm}-${dd}T${hh}-${mi}-${ss}`;
}

async function main() {
  console.log('🚀 Starting MovieLegend HRM Database JSON Export...');
  const startTime = Date.now();

  // 1. Fetch all public base tables
  const tables = await prisma.$queryRawUnsafe(`
    SELECT table_name 
    FROM information_schema.tables 
    WHERE table_schema = 'public' 
      AND table_type = 'BASE TABLE'
    ORDER BY table_name ASC;
  `);

  console.log(`📋 Found ${tables.length} tables in database.`);

  const exportData = {};
  const tableStats = {};
  let totalRecords = 0;

  // 2. Fetch data from each table
  for (let i = 0; i < tables.length; i++) {
    const tableName = tables[i].table_name;
    try {
      const rows = await prisma.$queryRawUnsafe(`SELECT * FROM "${tableName}";`);
      exportData[tableName] = rows;
      tableStats[tableName] = rows.length;
      totalRecords += rows.length;

      if (rows.length > 0) {
        console.log(` [${i + 1}/${tables.length}] ${tableName}: ${rows.length} records`);
      }
    } catch (err) {
      console.warn(` ⚠️ Could not export table ${tableName}: ${err.message}`);
      exportData[tableName] = [];
      tableStats[tableName] = 0;
    }
  }

  // 3. Construct export payload
  const result = {
    metadata: {
      exportedAt: new Date().toISOString(),
      system: 'MovieLegend HRM Database Export',
      totalTables: tables.length,
      totalRecords: totalRecords,
      tableStats: tableStats,
    },
    data: exportData,
  };

  // 4. Custom JSON replacer for BigInt, Buffer, etc.
  const jsonReplacer = (key, value) => {
    if (typeof value === 'bigint') {
      return value.toString();
    }
    if (value && value.type === 'Buffer' && Array.isArray(value.data)) {
      return Buffer.from(value.data).toString('base64');
    }
    return value;
  };

  const timestamp = getFormattedTimestamp();
  const fileName = `movielegend_hrm_export_${timestamp}.json`;
  
  // Output locations: project root and backend dir
  const projectRootPath = path.resolve(__dirname, '..', '..', fileName);
  const backendPath = path.resolve(__dirname, fileName);

  console.log('💾 Writing JSON output to file...');
  const jsonContent = JSON.stringify(result, jsonReplacer, 2);

  fs.writeFileSync(projectRootPath, jsonContent, 'utf8');
  console.log(`✅ Exported to project root: ${projectRootPath}`);

  const durationSec = ((Date.now() - startTime) / 1000).toFixed(2);
  const fileSizeMB = (Buffer.byteLength(jsonContent, 'utf8') / (1024 * 1024)).toFixed(2);

  console.log('----------------------------------------------------');
  console.log(`🎉 Export Completed Successfully in ${durationSec}s!`);
  console.log(`📊 Total Tables: ${tables.length}`);
  console.log(`📦 Total Records: ${totalRecords}`);
  console.log(`📁 File Size: ${fileSizeMB} MB`);
  console.log(`📄 Saved at: ${projectRootPath}`);
  console.log('----------------------------------------------------');
}

main()
  .catch((e) => {
    console.error('❌ Export failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
