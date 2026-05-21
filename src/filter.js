function getKeywords() {
  const raw = process.env.KEYWORDS || '';
  return raw
    .split(',')
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
}

function matchesKeywords(lead, keywords) {
  if (!keywords.length) return { match: true, found: [] };

  const haystack = [lead.title, lead.description, lead.category]
    .join(' ')
    .toLowerCase();

  const found = keywords.filter((kw) => haystack.includes(kw));
  return { match: found.length > 0, found };
}

module.exports = { getKeywords, matchesKeywords };
