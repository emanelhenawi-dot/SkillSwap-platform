
const patterns = {
  email: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,

  phone: /(?:\+?\d[\d\s()-]{7,}\d)/g,

  nationalId: /\b\d{14}\b/g
};

export function scanPrivacy(text = '') {

  const content = String(text);

  const findings = [];

  for (const [type, pattern] of Object.entries(patterns)) {

    pattern.lastIndex = 0;

    if (pattern.test(content)) {
      findings.push(type);
    }

  }

  return {
    passed: findings.length === 0,
    findings
  };

}
