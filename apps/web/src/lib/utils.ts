import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/**
 * 合并 className：clsx 处理条件，tailwind-merge 解决冲突
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * 根据置信度分数返回颜色标识
 * - green:  >= 0.85，高置信度，可自动通过
 * - yellow: 0.60 - 0.85，中等置信度，需人工复核
 * - red:    < 0.60，低置信度，必须人工确认
 */
export function confidenceColor(score: number): 'green' | 'yellow' | 'red' {
  if (score >= 0.85) return 'green';
  if (score >= 0.6) return 'yellow';
  return 'red';
}
