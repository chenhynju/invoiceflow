import { Injectable, Logger } from '@nestjs/common';

// 从 shared 包导入，路径相对于编译后结构（dev 用相对路径引用源）
import { DocumentFormat, ClassificationResult } from '@invoiceflow/shared';

/**
 * DocumentClassifier — 文档规格分类器
 *
 * 识别发票属于哪种标准规格，输出路由信号给 parser registry。
 *
 * 检测原则（确定性从高到低）：
 * 1. 扩展名 + MIME → 粗分类
 * 2. XML → 读根元素命名空间（UBL / CII / FatturaPA / 数电票）
 * 3. PDF → 查内嵌附件（ZUGFeRD/Factur-X）+ 元数据 XMP
 * 4. 图像 → OCR 路径
 *
 * 参考：
 * - Peppol BIS Billing 3.0: CustomizationID 包含 'urn:cen.eu:en16931:2017'
 * - ZUGFeRD/Factur-X: PDF/A-3 内嵌 'ZUGFeRD-invoice.xml' / 'factur-x.xml'
 * - 中国数电票 XML: 根元素含 'Invoice' 且带国家税务总局特征字段
 */
@Injectable()
export class ClassifierService {
  private readonly logger = new Logger(ClassifierService.name);

  /** 分类入口 */
  classify(file: Buffer, mimeType: string, filename: string): ClassificationResult {
    const lower = filename.toLowerCase();

    // 1. XML 文件（含 .p7m 签名变体）
    if (mimeType.includes('xml') || lower.endsWith('.xml')) {
      return this.classifyXml(file.toString('utf-8'));
    }

    // 意大利 FatturaPA 签名格式
    if (lower.endsWith('.p7m')) {
      return {
        format: DocumentFormat.FATTURAPA,
        signal: 'extension:.p7m (FatturaPA signed)',
        certainty: 0.95,
      };
    }

    // 2. OFD（中国版式文档，zip 容器）
    if (lower.endsWith('.ofd') || this.isOfdContainer(file)) {
      return {
        format: DocumentFormat.CN_OFD,
        signal: 'extension:.ofd / zip-container with OFD structure',
        certainty: 1.0,
      };
    }

    // 3. PDF
    if (mimeType.includes('pdf') || lower.endsWith('.pdf')) {
      return this.classifyPdf(file);
    }

    // 4. 图像
    if (/\.(jpg|jpeg|png|tiff|tif|bmp|webp)$/.test(lower) || mimeType.startsWith('image/')) {
      return {
        format: DocumentFormat.RASTER,
        signal: `image:${mimeType}`,
        certainty: 1.0,
      };
    }

    return { format: DocumentFormat.UNKNOWN, signal: 'no signal matched', certainty: 0 };
  }

  // ------------------------------------------------------------------
  // XML 分类：读根元素命名空间 + 特征字段
  // ------------------------------------------------------------------
  private classifyXml(xml: string): ClassificationResult {
    // 截取头部，避免大文件全量正则
    const head = xml.slice(0, 4096);

    // UBL 2.1（Peppol / EN 16931 / 新加坡 InvoiceNow）
    if (head.includes('urn:oasis:names:specification:ubl:schema:xsd:Invoice-2')) {
      // Peppol BIS 3.0 特征：CustomizationID 引用 EN 16931 规范
      const isPeppol = xml.includes('urn:cen.eu:en16931:2017');
      return {
        format: DocumentFormat.UBL,
        signal: `namespace:ubl-2${isPeppol ? ' + peppol-bis-3.0' : ''}`,
        certainty: 1.0,
      };
    }

    // UN/CEFACT CII（XRechnung / ZUGFeRD XML 部分 / Chorus Pro）
    if (
      head.includes('CrossIndustryInvoice') &&
      head.includes('urn:un:unece:uncefact:data:standard')
    ) {
      return {
        format: DocumentFormat.CII,
        signal: 'namespace:uncefact-crossindustryinvoice',
        certainty: 1.0,
      };
    }

    // 意大利 FatturaPA（官方命名空间 ivaservizi.agenziaentrate.gov.it，根元素 p:FatturaElettronica）
    if (
      head.includes('ivaservizi.agenziaentrate.gov.it') ||
      head.includes('FatturaElettronica') ||
      head.includes('fatturapa.gov.it')
    ) {
      return {
        format: DocumentFormat.FATTURAPA,
        signal: 'namespace:fatturapa (agenziaentrate)',
        certainty: 1.0,
      };
    }

    // 中国数电票 XML：根元素 <EInvoice>，无命名空间，含 20 位发票号码
    if (this.looksLikeCnEInvoice(xml)) {
      return {
        format: DocumentFormat.CN_EINVOICE_XML,
        signal: 'cn-einvoice-xml: <EInvoice> root + 20-digit number',
        certainty: 1.0,
      };
    }

    // 通用 XML 但认不出具体规格
    return { format: DocumentFormat.UNKNOWN, signal: 'xml:unrecognized namespace', certainty: 0.3 };
  }

  // ------------------------------------------------------------------
  // PDF 分类：查内嵌附件（ZUGFeRD/Factur-X）
  // ------------------------------------------------------------------
  private classifyPdf(file: Buffer): ClassificationResult {
    const text = file.toString('latin1'); // PDF 结构部分是 ASCII 可读

    // ZUGFeRD / Factur-X 内嵌附件名（PDF/A-3 的 AF 数组）
    const embeddedNames = ['factur-x.xml', 'zugferd-invoice.xml', 'ZUGFeRD-invoice.xml'];
    for (const name of embeddedNames) {
      if (text.includes(name)) {
        return {
          format: DocumentFormat.ZUGFERD,
          signal: `pdf-embedded:${name}`,
          certainty: 1.0,
        };
      }
    }

    // XMP 元数据中带 Factur-X / ZUGFeRD 标识
    if (text.includes('Factur-X') || text.includes('ZUGFeRD')) {
      return {
        format: DocumentFormat.ZUGFERD,
        signal: 'pdf-xmp:zugferd/factur-x marker',
        certainty: 0.9,
      };
    }

    // 无内嵌 XML → 数字 PDF（自由格式）
    return {
      format: DocumentFormat.DIGITAL_PDF,
      signal: 'pdf:no embedded xml',
      certainty: 1.0,
    };
  }

  // ------------------------------------------------------------------
  // 辅助检测
  // ------------------------------------------------------------------

  /** OFD 容器检测：zip 头 (PK\x03\x04) + 包含 OFD.xml 入口 */
  private isOfdContainer(file: Buffer): boolean {
    if (file.length < 4) return false;
    const isZip = file[0] === 0x50 && file[1] === 0x4b && file[2] === 0x03 && file[3] === 0x04;
    if (!isZip) return false;
    // 粗查内容中是否含 OFD 特征（完整解析需 unzip）
    const text = file.toString('latin1');
    return text.includes('OFD.xml') || text.includes('Doc_0');
  }

  /**
   * 中国数电票 XML 特征检测
   * 特征：根元素 <EInvoice>（无命名空间）+ Header/EIid 20 位发票号码
   * 兼容特征：含 SellerInformation/BuyerInformation 结构
   */
  private looksLikeCnEInvoice(xml: string): boolean {
    const head = xml.slice(0, 2048);
    const hasEInvoiceRoot = /<EInvoice[\s>]/.test(head);
    if (hasEInvoiceRoot) return true;
    // 宽松特征：20 位号码 + 买卖双方信息标签
    const has20DigitNumber = /<(?:\w+:)?EIid[^>]*>\d{20}</.test(xml);
    const hasSellerBuyer = xml.includes('SellerInformation') && xml.includes('BuyerInformation');
    return has20DigitNumber && hasSellerBuyer;
  }
}
