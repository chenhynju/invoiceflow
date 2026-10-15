import { Injectable, Logger } from '@nestjs/common';
import type { ForensicReport, ForensicSignal } from '@invoiceflow/shared';

/**
 * ForensicsService — 文档取证分析
 *
 * 识别伪造/篡改信号，产出 risk score。
 * 参考 AppZen / Veryfi 公开技术博客（见调研报告）。
 *
 * 原则：
 * 1. 元数据可剥离 → 不能单独定罪，仅作信号之一
 * 2. 整体风险 = max(各信号风险) 而非 sum，避免低危信号叠加误报
 * 3. 所有检查均为本地纯算法，不依赖外部 API
 */
@Injectable()
export class ForensicsService {
  private readonly logger = new Logger(ForensicsService.name);

  /** 可疑 PDF 生成器/编辑器关键词（来自行业公开数据） */
  private readonly SUSPICIOUS_PRODUCERS = [
    'photoshop',
    'gimp',
    'canva',
    'ilovepdf',
    'smallpdf',
    'pdfescape',
    'pdf24',
    'sejda',
    'foxit',
    'libreoffice',
    'openoffice',
    'microsoft word',
    'ms word',
    'powerpoint',
    'keynote',
    'pages',
    'dall-e',
    'midjourney',
    'stable diffusion',
    'chatgpt',
    'canva',
    'figma',
  ];

  /** 可信生成器白名单 */
  private readonly TRUSTED_PRODUCERS = [
    'adobe livecycle',
    'saperp',
    'oracle',
    'sap se',
    'ibm',
    'peppol',
    'zugferd',
    'rossum',
    'tungsten',
  ];

  /** 分析文件，返回取证报告 */
  analyze(file: Buffer, mimeType: string, filename: string): ForensicReport {
    const signals: ForensicSignal[] = [];

    if (mimeType.includes('pdf') || filename.toLowerCase().endsWith('.pdf')) {
      signals.push(...this.analyzePdf(file));
    }

    // 图像取证（预留 ELA 接口，暂不做实现）
    if (mimeType.startsWith('image/') || /\.(jpg|jpeg|png|tiff)$/.test(filename.toLowerCase())) {
      // ELA 在 JPEG 上有效，PNG 上无效；后续按需实现
      // signals.push(...this.analyzeImage(file));
    }

    // 综合风险：取 max，不叠加（避免低危信号叠加误报）
    const overallRisk = signals.length > 0 ? Math.max(...signals.map((s) => s.riskScore)) : 0;

    return { signals, overallRisk };
  }

  // ------------------------------------------------------------------
  // PDF 取证
  // ------------------------------------------------------------------
  private analyzePdf(file: Buffer): ForensicSignal[] {
    const signals: ForensicSignal[] = [];
    const text = file.toString('latin1');

    // 1. 元数据分析
    const meta = this.extractPdfMetadata(text);
    signals.push(this.checkMetadata(meta));

    // 2. 增量更新检测（xref 表数量）
    signals.push(this.checkIncrementalUpdates(text, meta));

    // 3. 日期一致性
    signals.push(this.checkDateConsistency(meta));

    return signals;
  }

  /** 从 PDF 文本中提取元数据字段 */
  private extractPdfMetadata(text: string): Record<string, string> {
    const meta: Record<string, string> = {};
    const fields = ['Producer', 'Creator', 'CreationDate', 'ModDate', 'Title', 'Author'];
    for (const field of fields) {
      // PDF 中元数据以 /Producer(Adobe PDF Library 15.0) 形式出现
      const re = new RegExp(`/${field}\\s*\\(([^)]+)\\)`, 'i');
      const m = text.match(re);
      if (m) meta[field] = m[1].trim();
    }
    return meta;
  }

  /** 检查 Producer/Creator 是否含可疑工具 */
  private checkMetadata(meta: Record<string, string>): ForensicSignal {
    const producer = (meta.Producer ?? '').toLowerCase();
    const creator = (meta.Creator ?? '').toLowerCase();
    const combined = `${producer} ${creator}`;

    const foundSuspicious = this.SUSPICIOUS_PRODUCERS.filter((k) => combined.includes(k));
    const foundTrusted = this.TRUSTED_PRODUCERS.filter((k) => combined.includes(k));

    if (foundSuspicious.length > 0) {
      return {
        name: 'pdf_metadata_suspicious',
        riskScore: 0.7,
        detail: `Producer/Creator 含可疑工具：${foundSuspicious.join(', ')}`,
      };
    }

    if (foundTrusted.length > 0) {
      return {
        name: 'pdf_metadata_trusted',
        riskScore: 0,
        detail: `Producer/Creator 为可信源：${foundTrusted.join(', ')}`,
      };
    }

    // 元数据为空或无法识别
    return {
      name: 'pdf_metadata_unknown',
      riskScore: 0.15,
      detail: producer || creator
        ? `Producer: ${producer || '(空)'}, Creator: ${creator || '(空)'}`
        : '元数据为空或已剥离',
    };
  }

  /** 检测增量更新次数 */
  private checkIncrementalUpdates(text: string, meta: Record<string, string>): ForensicSignal {
    // 统计 xref 表数量：每个修订版有一个 xref 表
    const xrefMatches = text.match(/\bxref\b/gi) || [];
    const xrefCount = xrefMatches.length;

    // 检查是否有 trailer（增量更新通常以 trailer 结尾）
    const trailerCount = (text.match(/\btrailer\b/gi) || []).length;

    // 创建日期 ≠ 修改日期
    const creationDate = meta.CreationDate ?? '';
    const modDate = meta.ModDate ?? '';
    const datesDiffer = creationDate && modDate && creationDate !== modDate;

    if (xrefCount > 1 && datesDiffer) {
      return {
        name: 'pdf_incremental_updates',
        riskScore: 0.5,
        detail: `PDF 含 ${xrefCount} 个 xref 表，创建后 ${datesDiffer ? '已修改' : '未修改'}`,
      };
    }

    if (xrefCount > 1) {
      return {
        name: 'pdf_multiple_xref',
        riskScore: 0.25,
        detail: `PDF 含 ${xrefCount} 个 xref 表，但日期一致，可能是合法注释/签名`,
      };
    }

    return {
      name: 'pdf_single_xref',
      riskScore: 0,
      detail: `PDF 为单版（${xrefCount} 个 xref 表）`,
    };
  }

  /** 日期一致性检查 */
  private checkDateConsistency(meta: Record<string, string>): ForensicSignal {
    const creation = meta.CreationDate ?? '';
    const mod = meta.ModDate ?? '';

    if (!creation || !mod) {
      return {
        name: 'pdf_date_consistency',
        riskScore: 0.1,
        detail: creation ? '仅有 CreationDate，无 ModDate' : mod ? '仅有 ModDate，无 CreationDate' : '无日期元数据',
      };
    }

    const c = this.parsePdfDate(creation);
    const m = this.parsePdfDate(mod);

    if (c && m && m < c) {
      return {
        name: 'pdf_date_inconsistency',
        riskScore: 0.8,
        detail: `ModDate (${mod}) 早于 CreationDate (${creation})——存在篡改迹象`,
      };
    }

    // 未来日期检测
    const now = new Date();
    if (c && c > now) {
      return {
        name: 'pdf_future_date',
        riskScore: 0.6,
        detail: `CreationDate 为未来日期：${creation}`,
      };
    }
    if (m && m > now) {
      return {
        name: 'pdf_future_date',
        riskScore: 0.6,
        detail: `ModDate 为未来日期：${mod}`,
      };
    }

    return {
      name: 'pdf_date_consistency',
      riskScore: 0,
      detail: `日期一致：创建 ${creation}，修改 ${mod}`,
    };
  }

  /** 解析 PDF 日期格式 D:YYYYMMDDHHmmSSOHH'mm' → JS Date */
  private parsePdfDate(dstr: string): Date | null {
    try {
      const m = dstr.match(/D:(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/);
      if (!m) return null;
      return new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`);
    } catch {
      return null;
    }
  }
}
