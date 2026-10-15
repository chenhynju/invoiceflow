import type { TaxIdCheckResult } from '@invoiceflow/shared';

/**
 * 税号校验位算法集
 *
 * 算法来源（调研自官方规范）：
 * - GB32100-2015：中国统一社会信用代码（市场监管总局）
 * - UK VAT MOD97/9755：HMRC 双方案校验
 * - ABN：澳洲 mod 89 加权校验
 * - 德国 VAT：ISO/IEC 7064 MOD 11,10
 * - 法国 TVA：SIREN Luhn + key = (12 + 3×(SIREN mod 97)) mod 97
 * - IBAN：ISO 13616 MOD-97
 *
 * 所有算法均为本地确定性校验，不依赖外部 API。
 */

// ---------------------------------------------------------------------------
// 中国统一社会信用代码（GB 32100-2015）
// 18 位：1位登记管理部门 + 1位机构类别 + 6位行政区划 + 9位组织机构代码 + 1位校验位
// ---------------------------------------------------------------------------

const GB32100_CHARSET = '0123456789ABCDEFGHJKLMNPQRTUWXY'; // 31 字符，排除 I O Z S V
const GB32100_WEIGHTS = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28];

export function checkCnUscc(code: string): TaxIdCheckResult {
  const normalized = code.trim().toUpperCase();
  if (!/^[0-9A-Z]{18}$/.test(normalized)) {
    return { valid: false, scheme: 'gb32100', detail: '格式不符：需 18 位字母数字' };
  }
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const val = GB32100_CHARSET.indexOf(normalized[i]);
    if (val === -1) {
      return { valid: false, scheme: 'gb32100', detail: `第 ${i + 1} 位字符非法：${normalized[i]}` };
    }
    sum += val * GB32100_WEIGHTS[i];
  }
  const checkVal = (31 - (sum % 31)) % 31;
  const expected = GB32100_CHARSET[checkVal];
  const valid = normalized[17] === expected;
  return {
    valid,
    scheme: 'gb32100',
    detail: valid ? '校验位通过' : `校验位应为 ${expected}，实际为 ${normalized[17]}`,
  };
}

// ---------------------------------------------------------------------------
// 英国 VAT（HMRC 双方案）
// 标准方案（2009 前）：(8d1+7d2+...+2d7 + N) mod 97 = 0
// MOD 9755 方案（2009 后）：(T + 55 + N) mod 97 = 0
// 实践：两方案都试，任一通过即有效
// ---------------------------------------------------------------------------

export function checkUkVat(vat: string): TaxIdCheckResult {
  const normalized = vat.trim().toUpperCase().replace(/^GB/, '').replace(/^XI/, '');
  if (!/^\d{9}$/.test(normalized)) {
    return { valid: false, scheme: 'uk_vat', detail: '格式不符：GB/XI + 9 位数字' };
  }
  const d = normalized.split('').map(Number);
  const weights = [8, 7, 6, 5, 4, 3, 2];
  const t = weights.reduce((acc, w, i) => acc + w * d[i], 0);
  const n = 10 * d[7] + d[8];

  const standardPass = (t + n) % 97 === 0;
  const mod9755Pass = (t + 55 + n) % 97 === 0;
  const valid = standardPass || mod9755Pass;

  return {
    valid,
    scheme: standardPass ? 'uk_vat_mod97' : mod9755Pass ? 'uk_vat_mod9755' : 'uk_vat',
    detail: valid
      ? `校验通过（${standardPass ? '标准方案' : 'MOD 9755 方案'}）`
      : `两方案均未通过：标准差 ${(t + n) % 97}，9755 差 ${(t + 55 + n) % 97}`,
  };
}

// ---------------------------------------------------------------------------
// 澳洲 ABN（mod 89 加权校验）
// 首位减 1，权重 10,1,3,5,7,9,11,13,15,17,19，总和 mod 89 = 0
// ---------------------------------------------------------------------------

export function checkAbn(abn: string): TaxIdCheckResult {
  const digits = abn.replace(/\s/g, '');
  if (!/^\d{11}$/.test(digits)) {
    return { valid: false, scheme: 'abn', detail: '格式不符：11 位数字' };
  }
  const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  const d = digits.split('').map(Number);
  d[0] -= 1; // 首位减 1
  const sum = d.reduce((acc, v, i) => acc + v * weights[i], 0);
  const valid = sum % 89 === 0;
  return {
    valid,
    scheme: 'abn',
    detail: valid ? '校验通过' : `加权总和 ${sum}，mod 89 = ${sum % 89}（应为 0）`,
  };
}

// ---------------------------------------------------------------------------
// 德国 VAT（ISO/IEC 7064 MOD 11,10）
// DE + 9 位，前 8 位计算第 9 位
// ---------------------------------------------------------------------------

export function checkDeVat(vat: string): TaxIdCheckResult {
  const normalized = vat.trim().toUpperCase().replace(/^DE/, '');
  if (!/^\d{9}$/.test(normalized)) {
    return { valid: false, scheme: 'de_vat', detail: '格式不符：DE + 9 位数字' };
  }
  const d = normalized.split('').map(Number);
  let p = 10;
  for (let i = 0; i < 8; i++) {
    let s = (d[i] + p) % 10;
    if (s === 0) s = 10;
    p = (2 * s) % 11;
  }
  const r = 11 - p;
  const expected = r === 10 ? 0 : r;
  const valid = d[8] === expected;
  return {
    valid,
    scheme: 'de_vat_mod1110',
    detail: valid ? '校验通过' : `第 9 位应为 ${expected}，实际为 ${d[8]}`,
  };
}

// ---------------------------------------------------------------------------
// 法国 TVA（SIREN Luhn + key 公式）
// FR + 2 位 key + 9 位 SIREN
// ---------------------------------------------------------------------------

export function checkFrVat(vat: string): TaxIdCheckResult {
  const normalized = vat.trim().toUpperCase().replace(/^FR/, '');
  if (!/^[0-9A-Z]{2}\d{9}$/.test(normalized)) {
    return { valid: false, scheme: 'fr_vat', detail: '格式不符：FR + 2 位 key + 9 位 SIREN' };
  }
  const key = normalized.slice(0, 2);
  const siren = normalized.slice(2);

  // SIREN Luhn 校验
  let luhnSum = 0;
  for (let i = 0; i < 9; i++) {
    let digit = Number(siren[i]);
    if (i % 2 === 0) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    luhnSum += digit;
  }
  const sirenValid = luhnSum % 10 === 0;

  // 数字 key 可验证：key = (12 + 3 × (SIREN mod 97)) mod 97
  let keyValid: boolean | null = null;
  if (/^\d{2}$/.test(key)) {
    const expectedKey = (12 + 3 * (Number(siren) % 97)) % 97;
    keyValid = Number(key) === expectedKey;
  }

  const valid = sirenValid && (keyValid !== false);
  return {
    valid,
    scheme: 'fr_vat',
    detail: valid
      ? `校验通过（SIREN Luhn ${sirenValid ? '✓' : '✗'}，key ${keyValid === null ? '字母key跳过' : keyValid ? '✓' : '✗'}）`
      : `校验失败（SIREN Luhn ${sirenValid ? '✓' : '✗'}，key ${keyValid === false ? '✗' : '未验'}）`,
  };
}

// ---------------------------------------------------------------------------
// IBAN MOD-97（ISO 13616）
// ---------------------------------------------------------------------------

export function checkIban(iban: string): TaxIdCheckResult {
  const normalized = iban.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(normalized)) {
    return { valid: false, scheme: 'iban_mod97', detail: '格式不符' };
  }
  // 前 4 位移到末尾，字母转数字（A=10 ... Z=35）
  const rearranged = normalized.slice(4) + normalized.slice(0, 4);
  const digits = rearranged
    .split('')
    .map((c) => (/[A-Z]/.test(c) ? String(c.charCodeAt(0) - 55) : c))
    .join('');
  // 分块计算 mod 97（避免大数溢出）
  let remainder = '';
  for (const ch of digits) {
    remainder = String(Number(remainder + ch) % 97);
  }
  const valid = Number(remainder) === 1;
  return {
    valid,
    scheme: 'iban_mod97',
    detail: valid ? '校验通过' : `MOD-97 余 ${remainder}（应为 1）`,
  };
}

// ---------------------------------------------------------------------------
// 统一入口：按地区前缀自动选择校验方案
// ---------------------------------------------------------------------------

export function checkTaxId(taxId: string): TaxIdCheckResult {
  const t = taxId.trim().toUpperCase();

  // 中国统一社会信用代码：18 位
  if (/^[0-9A-Z]{18}$/.test(t)) {
    return checkCnUscc(t);
  }
  // 英国：GB/XI + 9 位
  if (/^(GB|XI)\d{9}$/.test(t) || /^\d{9}$/.test(t)) {
    return checkUkVat(t);
  }
  // 澳洲：11 位纯数字
  if (/^\d{11}$/.test(t)) {
    return checkAbn(t);
  }
  // 德国：DE + 9 位
  if (/^DE\d{9}$/.test(t)) {
    return checkDeVat(t);
  }
  // 法国：FR + 2 + 9
  if (/^FR[0-9A-Z]{2}\d{9}$/.test(t)) {
    return checkFrVat(t);
  }
  // IBAN：国家码 + 2 位校验位
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{4,}/.test(t) && t.length >= 15) {
    return checkIban(t);
  }

  return { valid: true, scheme: 'unknown', detail: '未识别的税号格式，跳过校验位检查' };
}
