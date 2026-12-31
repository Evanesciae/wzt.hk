import type { KbNote } from '../server/types';

function label(tag: string) {
  return tag.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

export function topicKey(tag: string) {
  return label(tag).toLowerCase();
}

export function topicHref(key: string) {
  return key ? '/topics/?tag=' + encodeURIComponent(key) : '/topics/';
}

// Keep the first spelling for display and count a tag only once per article.
export function noteTopics(tags: string[]) {
  const names = new Map<string, string>();
  for (const tag of tags) {
    const name = label(tag);
    const key = name.toLowerCase();
    if (key && !names.has(key)) names.set(key, name);
  }
  return names;
}

export function browseTopics(notes: KbNote[], selected: string) {
  const matches: KbNote[] = [];
  const counts = new Map<string, { key: string; name: string; count: number }>();
  for (const note of notes) {
    const tags = noteTopics(note.tags);
    if (selected && !tags.has(selected)) continue;
    if (selected) matches.push({ ...note, tags: [...tags.values()] });
    for (const [key, name] of tags) {
      const item = counts.get(key);
      if (item) item.count++;
      else counts.set(key, { key, name, count: 1 });
    }
  }
  const current = counts.get(selected);
  counts.delete(selected);
  const topics = [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));
  return { current, topics, matches };
}
