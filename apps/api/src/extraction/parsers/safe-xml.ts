import { SaxesParser } from 'saxes';
import { TextDecoder } from 'node:util';

export interface XmlNode {
  name: string;
  uri: string;
  text: string;
  attributes: Record<string, string>;
  children: XmlNode[];
}

// No network/DTD resolver. Limits apply before building a bounded tree.
export function parseXml(file: Buffer): XmlNode {
  if (file.length > 10 * 1024 * 1024) throw new Error('XML exceeds 10MB');
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(file);
  const parser = new SaxesParser({ xmlns: true });
  const stack: XmlNode[] = [];
  let root: XmlNode | undefined;
  let count = 0;
  parser.on('xmldecl', declaration => {
    if (declaration.encoding && declaration.encoding.toUpperCase() !== 'UTF-8') throw new Error('Only UTF-8 XML is supported');
  });
  parser.on('doctype', () => { throw new Error('XML DOCTYPE is not supported'); });
  parser.on('error', error => { throw error; });
  parser.on('opentag', tag => {
    if (stack.length >= 64 || ++count > 100000) throw new Error('XML structure limit exceeded');
    const node: XmlNode = { name: tag.local, uri: tag.uri, text: '', attributes: {}, children: [] };
    for (const attribute of Object.values(tag.attributes)) node.attributes[attribute.name] = attribute.value;
    if (stack.length) stack[stack.length - 1].children.push(node);
    else root = node;
    stack.push(node);
  });
  const append = (text: string) => {
    if (stack.length) stack[stack.length - 1].text += text;
  };
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', () => { stack.pop(); });
  parser.write(xml).close();
  if (!root) throw new Error('XML root missing');
  return root;
}

export const children = (node: XmlNode | undefined, name: string, uri: string): XmlNode[] =>
  node?.children.filter(child => child.name === name && child.uri === uri) ?? [];
export const child = (node: XmlNode | undefined, name: string, uri: string): XmlNode | undefined => {
  const nodes = children(node, name, uri);
  if (nodes.length > 1) throw new Error(`Ambiguous XML field: ${name}`);
  return nodes[0];
};
export const text = (node: XmlNode | undefined): string | undefined => {
  if (node?.children.length) throw new Error('Expected scalar XML value');
  return node?.text.trim() || undefined;
};
export function decimal(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!/^-?\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) throw new Error('Invalid XML decimal');
  return value;
}
