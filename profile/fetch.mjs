// Reads public GitHub data for the profile cards and saves it to profile/data/github.json.
// Needs GITHUB_TOKEN. Without it, it prints a message and exits cleanly (the cards then use sample data).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(path.join(HERE, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('GITHUB_TOKEN is not set, so nothing was fetched. The cards will show sample data.');
  process.exit(0);
}

async function gql(query, variables = {}) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'profile-cards',
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors) {
    throw new Error(`GitHub API error (${res.status}): ${JSON.stringify(body.errors ?? body.message ?? body)}`);
  }
  return body.data;
}

const login = config.username;
const LEVEL = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };

const { user } = await gql(
  `query($login: String!) {
    user(login: $login) {
      login
      name
      avatarUrl(size: 460)
      followers { totalCount }
      pullRequests { totalCount }
      issues { totalCount }
      contributionsCollection {
        contributionYears
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount contributionLevel weekday } }
        }
      }
    }
  }`,
  { login },
);
if (!user) throw new Error(`GitHub user "${login}" was not found.`);

// Every public repo the user owns (paged).
const repos = [];
let totalRepos = 0;
let after = null;
do {
  const d = await gql(
    `query($login: String!, $after: String) {
      user(login: $login) {
        repositories(first: 100, after: $after, ownerAffiliations: OWNER, privacy: PUBLIC) {
          totalCount
          pageInfo { hasNextPage endCursor }
          nodes {
            name
            isFork
            stargazerCount
            primaryLanguage { name color }
            languages(first: 25, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } }
          }
        }
      }
    }`,
    { login, after },
  );
  const r = d.user.repositories;
  totalRepos = r.totalCount;
  repos.push(...r.nodes);
  after = r.pageInfo.hasNextPage ? r.pageInfo.endCursor : null;
} while (after);

// Commits across every year the user has contributions in.
const years = user.contributionsCollection.contributionYears;
let commits = 0;
if (years.length) {
  const fields = years
    .map((y) => `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") { totalCommitContributions }`)
    .join('\n');
  const d = await gql(`query($login: String!) { user(login: $login) { ${fields} } }`, { login });
  for (const y of years) commits += d.user[`y${y}`]?.totalCommitContributions ?? 0;
}

const own = repos.filter((r) => !r.isFork);
const ignore = new Set(config.languages?.ignore ?? []);
const langs = new Map();
for (const r of own) {
  for (const e of r.languages.edges) {
    if (ignore.has(e.node.name)) continue;
    const cur = langs.get(e.node.name) ?? { name: e.node.name, color: e.node.color, size: 0 };
    cur.size += e.size;
    langs.set(e.node.name, cur);
  }
}

const cal = user.contributionsCollection.contributionCalendar;
const out = {
  login: user.login,
  name: user.name,
  followers: user.followers.totalCount,
  stats: {
    commits,
    prs: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars: own.reduce((s, r) => s + r.stargazerCount, 0),
    repos: totalRepos,
  },
  languages: [...langs.values()].sort((a, b) => b.size - a.size),
  calendar: {
    total: cal.totalContributions,
    weeks: cal.weeks.map((w) =>
      w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount, level: LEVEL[d.contributionLevel] ?? 0, weekday: d.weekday })),
    ),
  },
  repoLanguages: Object.fromEntries(repos.map((r) => [r.name, r.primaryLanguage])),
};

await mkdir(path.join(HERE, 'data'), { recursive: true });
await writeFile(path.join(HERE, 'data', 'github.json'), JSON.stringify(out, null, 2) + '\n');

// The header photo follows the GitHub profile picture: download the current one every run.
if ((config.photo?.source ?? 'github') === 'github' && user.avatarUrl) {
  const res = await fetch(user.avatarUrl);
  if (res.ok) {
    await writeFile(path.join(HERE, 'data', 'avatar'), Buffer.from(await res.arrayBuffer()));
    console.log('Downloaded the current GitHub profile picture.');
  } else {
    console.warn(`Could not download the profile picture (${res.status}); the header keeps profile/${config.photo?.file ?? 'avatar.jpg'}.`);
  }
}
const s = out.stats;
console.log(
  `Fetched ${out.login}: ${s.commits} commits, ${s.prs} PRs, ${s.issues} issues, ${s.stars} stars, ${s.repos} repos, ` +
    `${out.calendar.total} contributions in the last year, ${out.languages.length} languages.`,
);
