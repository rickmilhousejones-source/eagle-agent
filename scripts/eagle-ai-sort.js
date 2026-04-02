#!/usr/bin/env node

/**
 * Eagle AI Sort Script
 * Uses Gemini 2.0 Flash Vision API to analyze Eagle library items
 * and automatically tag + organize them into folders.
 * 
 * Usage:
 *   node scripts/eagle-ai-sort.js
 * 
 * Requires:
 *   - GEMINI_API_KEY environment variable
 *   - Running Eagle app with MCP plugin enabled (port 41596)
 */

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

// ==================== Configuration ====================

const EAGLE_API = 'http://localhost:41596/api';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = 'gemini-2.0-flash';
const BATCH_SIZE = 10; // Process this many items per batch to avoid rate limits

if (!GEMINI_API_KEY) {
  console.error('❌ GEMINI_API_KEY environment variable not set.');
  console.error('   Set it with: set GEMINI_API_KEY=your-key-here');
  process.exit(1);
}

// ==================== Eagle API Helper ====================

function eagleCall(method, params = {}) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({ method, params });
    const options = {
      hostname: 'localhost',
      port: 41596,
      path: '/api/' + method,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
      },
    };

    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(new Error(`Failed to parse response: ${body}`));
        }
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

// ==================== Gemini API Helper ====================

function imageToBase64(filePath) {
  try {
    const data = fs.readFileSync(filePath);
    return data.toString('base64');
  } catch (e) {
    return null;
  }
}

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mimeMap = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
  };
  return mimeMap[ext] || 'image/jpeg';
}

async function analyzeImageWithGemini(imagePath, filename, existingTags) {
  const base64Image = imageToBase64(imagePath);
  if (!base64Image) return null;

  const mimeType = getMimeType(imagePath);

  const prompt = `你是一个设计素材分类助手。分析这张图片，返回 JSON 格式的分类结果。

文件名：${filename}
已有标签：${existingTags.join(', ') || '无'}

请分析：
1. 图片的主要用途/类型（如：画册版式、海报、包装、PPT、样机、图标、插画、文字设计、图表、展板、文化墙等）
2. 主要颜色（如：蓝色系、红色系、黑白灰、多彩等）
3. 是否有 logo（主体是 logo 还是包含 logo）
4. 是否是样机/mockup
5. 关键视觉元素

返回严格的 JSON 格式（不要其他文字）：
{
  "purpose": "用途类型",
  "colors": ["颜色1", "颜色2"],
  "isLogo": false,
  "isMockup": false,
  "elements": ["元素1", "元素2"],
  "confidence": 0.8
}`;

  const requestBody = {
    contents: [
      {
        parts: [
          { text: prompt },
          {
            inline_data: {
              mime_type: mimeType,
              data: base64Image,
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 500,
    },
  };

  return new Promise((resolve, reject) => {
    const data = JSON.stringify(requestBody);
    const options = {
      hostname: 'generativelanguage.googleapis.com',
      path: `/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
      },
    };

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          const result = JSON.parse(body);
          const text = result.candidates?.[0]?.content?.parts?.[0]?.text;
          if (!text) {
            resolve(null);
            return;
          }
          // Extract JSON from response
          const jsonMatch = text.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            resolve(JSON.parse(jsonMatch[0]));
          } else {
            resolve(null);
          }
        } catch (e) {
          resolve(null);
        }
      });
    });
    req.on('error', (e) => resolve(null));
    req.write(data);
    req.end();
  });
}

// ==================== Tag & Folder Mapping ====================

function mapPurposeToFolder(purpose) {
  const p = purpose.toLowerCase();
  if (p.includes('画册') || p.includes('版式')) return 'LPJ8U34042P60'; // ▼画册版式
  if (p.includes('包装')) return 'LQBZ9X7SFP8SC'; // ▼包装设计
  if (p.includes('会议') || p.includes('kv')) return 'M4MH2EFUDPB40'; // 会议主kv
  if (p.includes('文化墙')) return 'MHEL4P19G71ER'; // 文化墙
  if (p.includes('导视') || p.includes('指示')) return 'MJTR2M59LE1O4'; // 导视设计
  if (p.includes('海报')) return 'M8QR5LTXRJG1E'; // ▼海报
  if (p.includes('长图')) return 'LMEKFE5B08NRD'; // ▼长图
  if (p.includes('三折页') || p.includes('折页')) return 'LMEKFE5BEZCNY'; // ▼三折页
  if (p.includes('ppt')) return 'LMEKFE5BMZSPJ'; // ▼PPT
  if (p.includes('展板') || p.includes('易拉宝')) return 'MG08JT9AWGRC7'; // ▼展板/易拉宝
  if (p.includes('样机') || p.includes('mockup')) return 'LMEKFE5FC00TG'; // 画册（样机）
  if (p.includes('图标')) return 'LMEKFE47XH60I'; // ▼图标、辅助图形
  if (p.includes('插画')) return 'LMEKFE4KOF1Q9'; // ▼插画
  if (p.includes('图表') || p.includes('信息图')) return 'LMEKFE47RFZH7'; // ▼📊图表
  if (p.includes('文字') || p.includes('字体') || p.includes('logo')) return 'M4MH30EAKO9LV'; // ...文字效果
  if (p.includes('页眉') || p.includes('页码')) return 'M8QTYME78T9OY'; // ▼页眉页码/标题
  return null;
}

function mapColorsToTags(colors) {
  const colorMap = {
    '蓝': '蓝色系',
    '红': '红色系',
    '绿': '绿色系',
    '黄': '黄色系',
    '橙': '橙色系',
    '紫': '紫色系',
    '黑': '黑白灰',
    '白': '黑白灰',
    '灰': '黑白灰',
    '多彩': '多彩 多种颜色（≥2）',
    '渐变': '渐变',
  };
  const tags = [];
  for (const [key, tag] of Object.entries(colorMap)) {
    if (colors.some((c) => c.includes(key))) {
      tags.push(tag);
    }
  }
  return tags;
}

// ==================== Main Logic ====================

async function main() {
  console.log('🔍 获取选中素材...');
  const selected = await eagleCall('item_get_selected');
  if (!selected.data || selected.data.length === 0) {
    console.log('⚠️  没有选中的素材。请在 Eagle 中选中素材后运行此脚本。');
    process.exit(0);
  }

  console.log(`📋 选中 ${selected.data.length} 个素材，开始 AI 分析...\n`);

  // Get all existing tags
  const tagsRes = await eagleCall('tag_get');
  const existingTags = tagsRes.data?.map((t) => t.name) || [];

  // Get all folders
  const foldersRes = await eagleCall('folder_get', { fullDetails: true });

  let processed = 0;
  let skipped = 0;
  let errors = 0;

  for (let i = 0; i < selected.data.length; i += BATCH_SIZE) {
    const batch = selected.data.slice(i, i + BATCH_SIZE);
    const batchNum = Math.floor(i / BATCH_SIZE) + 1;
    const totalBatches = Math.ceil(selected.data.length / BATCH_SIZE);

    console.log(`📦 批次 ${batchNum}/${totalBatches} (${batch.length} 个素材)`);

    for (const item of batch) {
      try {
        // Get full details
        const detail = await eagleCall('item_get', {
          ids: [item.id],
          fullDetails: true,
        });
        const fullItem = detail.data?.[0];
        if (!fullItem) {
          console.log(`  ⚠️  ${item.name} - 获取详情失败`);
          errors++;
          continue;
        }

        const imagePath = fullItem.path || fullItem.filePath;
        if (!imagePath || !fs.existsSync(imagePath)) {
          console.log(`  ⚠️  ${item.name} - 文件不存在`);
          skipped++;
          continue;
        }

        // Analyze with Gemini
        console.log(`  🔎 分析: ${item.name}`);
        const analysis = await analyzeImageWithGemini(
          imagePath,
          item.name,
          item.tags || []
        );

        if (!analysis) {
          console.log(`  ⚠️  ${item.name} - AI 分析失败`);
          errors++;
          continue;
        }

        // Determine tags
        const newTags = [];
        const colorTags = mapColorsToTags(analysis.colors || []);
        newTags.push(...colorTags);

        if (analysis.purpose) {
          // Map purpose to existing tags
          const purposeTag = existingTags.find(
            (t) =>
              t.includes(analysis.purpose) ||
              analysis.purpose.includes(t.split(' ')[0])
          );
          if (purposeTag) newTags.push(purposeTag);
        }

        if (analysis.isMockup) newTags.push('样机');

        // Remove duplicates
        const uniqueTags = [...new Set(newTags)];

        // Add tags
        if (uniqueTags.length > 0) {
          await eagleCall('item_add_tags', {
            ids: [item.id],
            tags: uniqueTags,
          });
        }

        // Determine folder
        const folderId = mapPurposeToFolder(analysis.purpose || '');
        if (folderId) {
          await eagleCall('item_add_to_folders', {
            ids: [item.id],
            folders: [folderId],
          });
          console.log(
            `  ✅ ${item.name} → 标签: ${uniqueTags.join(', ') || '无'} | 文件夹: ${folderId}`
          );
        } else {
          console.log(
            `  ✅ ${item.name} → 标签: ${uniqueTags.join(', ') || '无'} | 文件夹: 无匹配`
          );
        }

        processed++;

        // Rate limiting - wait between requests
        await new Promise((r) => setTimeout(r, 1500));
      } catch (e) {
        console.log(`  ❌ ${item.name} - 错误: ${e.message}`);
        errors++;
      }
    }
  }

  console.log(`\n📊 处理完成！`);
  console.log(`   ✅ 成功: ${processed}`);
  console.log(`   ⚠️  跳过: ${skipped}`);
  console.log(`   ❌ 错误: ${errors}`);
}

main().catch((e) => {
  console.error('Fatal error:', e);
  process.exit(1);
});
