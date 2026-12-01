import type {
  ArticleDetail,
  ArticleSummary,
  AdminSummary,
  BaiduHealth,
  BbsPost,
  PublicPost,
  BbsSettings,
  FeatureCollection,
  MapConfig,
  PlantInfo,
  SiteProfile,
  SiteStats,
  TaxonNode,
  TimelineItem,
} from "./types";
import { ASSET_BASE, STATIC_MODE } from "./env";
import { plantImage } from "./utils/plants";
import { readPreference, writePreference } from "./utils/storage";

async function readAsset(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`资源加载失败: ${response.status}`);
  return response;
}

const RAW_API_BASE = (
  import.meta.env.VITE_API_BASE_URL ??
  import.meta.env.VITE_API_BASE ??
  "http://localhost:3000/api"
).trim();
const API_BASE = RAW_API_BASE.endsWith("/")
  ? RAW_API_BASE.slice(0, -1)
  : RAW_API_BASE;

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body) headers.set("Content-Type", "application/json");
  const response = await fetch(`${API_BASE}${url}`, { ...init, headers });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(`请求失败 (${response.status}) ${body?.message || ""}`.trim());
  }
  return (await response.json()) as T;
}



const staticProfile: SiteProfile = {
  title: "素不莳花",
  slogan: "为每一个喜爱植物的你",
  org: "同济大学植物资源网 项目组",
  address: "上海市杨浦区四平路1239号",
  email: "tongjiplants@163.com",
  beian: "粤ICP备18127149号",
  beianUrl: "https://beian.miit.gov.cn/",
};

const staticTimeline: TimelineItem[] = [
  { time: "2018.05.19", content: "桥梁馆，引入：玉山枫（疑似，尚未定种）。" },
  { time: "2018", content: "梧桐（消失）。" },
  { time: "2018", content: "瑞安楼，锦绣苋→四季海棠。" },
  { time: "2018", content: "东门，朱唇→四季海棠。" },
  { time: "2017", content: "东门，紫罗兰→朱唇。" },
  { time: "2017", content: "东门，香彩雀→紫罗兰。" },
  { time: "2017", content: "东南区，引入：变叶木、碧冬茄、天竺葵。" },
  {
    time: "2017.05.01",
    content: "人工湿地，引入：直立冬青、花叶杞柳、美女樱、毛地黄、天人菊。",
  },
  {
    time: "2017.05.01",
    content: "南门，引入：金叶金钱蒲、蓝羊茅、中华蚊母树、玉簪、水果蓝。",
  },
];

let legacyPointsCache: FeatureCollection | null = null;
let legacyPointsRequest: Promise<FeatureCollection> | null = null;
let catalogRequest: Promise<PlantInfo[]> | null = null;

const loadLegacyPoints = async (): Promise<FeatureCollection> => {
  if (legacyPointsCache) {
    return legacyPointsCache;
  }
  if (legacyPointsRequest) return legacyPointsRequest;
  legacyPointsRequest = (async () => {
    const [text, supplement] = await Promise.all([
      readAsset(`${ASSET_BASE}legacy/data/ligneous_plants.geojson.js`).then((r) => r.text()),
      readAsset(`${ASSET_BASE}maps/campus-supplement.geojson`).then((r) => r.json() as Promise<FeatureCollection>),
    ]);
    const jsonText = text
      .replace(/^\uFEFF/, "")
      .replace(/^\s*var\s+\w+\s*=\s*/i, "")
      .replace(/;\s*$/, "")
      .trim();
    const parsed = JSON.parse(jsonText) as FeatureCollection;
    if (parsed.type !== "FeatureCollection" || !Array.isArray(parsed.features))
      throw new Error("植物地图数据格式有误");
    if (supplement.type !== "FeatureCollection" || !Array.isArray(supplement.features))
      throw new Error("校园补充点位格式有误");
    legacyPointsCache = { type: "FeatureCollection", features: [...parsed.features, ...supplement.features] };
    return legacyPointsCache;
  })();
  try {
    return await legacyPointsRequest;
  } finally {
    legacyPointsRequest = null;
  }
};

const buildTaxonTree = (plants: PlantInfo[]): TaxonNode[] => {
  const familyMap = new Map<string, Map<string, Set<string>>>();
  for (const plant of plants) {
    const family = (plant.category || "未知科").trim();
    const genus = (plant.family || "未知属").trim();
    const species = (plant.chinese_name || "").trim();
    if (!species) continue;
    if (!familyMap.has(family)) {
      familyMap.set(family, new Map());
    }
    const genusMap = familyMap.get(family)!;
    if (!genusMap.has(genus)) {
      genusMap.set(genus, new Set());
    }
    if (species) {
      genusMap.get(genus)!.add(species);
    }
  }
  return [...familyMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], "zh-CN"))
    .map(([familyName, genusMap]) => ({
      familyName,
      genera: [...genusMap.entries()]
        .sort((a, b) => a[0].localeCompare(b[0], "zh-CN"))
        .map(([genusName, speciesSet]) => ({
          genusName,
          species: [...speciesSet].sort((a, b) => a.localeCompare(b, "zh-CN")),
        })),
    }));
};

function loadCatalog(): Promise<PlantInfo[]> {
  catalogRequest ??= readAsset(`${ASSET_BASE}catalog/species.json`)
    .then((response) => response.json() as Promise<PlantInfo[]>)
    .then((plants) => plants.map((p) => ({ ...p, imageUrl: plantImage(p.chinese_name) }))
      .sort((a, b) => a.chinese_name.localeCompare(b.chinese_name, "zh-CN")))
    .catch((error) => {
      catalogRequest = null;
      throw error;
    });
  return catalogRequest;
}

const readStaticVisits = () =>
  Number(readPreference("tongjiplants_static_visits", "0")) || 0;
const writeStaticVisits = (count: number) =>
  writePreference("tongjiplants_static_visits", String(count));

const getStaticArticles = async (): Promise<ArticleSummary[]> => {
  return readAsset(`${ASSET_BASE}articles/index.json`).then((r) => r.json());
};

const toStaticUrl = (rawPath: string) => {
  if (/^https?:\/\//i.test(rawPath)) {
    return rawPath;
  }
  if (rawPath.startsWith("/")) {
    return `${ASSET_BASE}${rawPath.slice(1)}`;
  }
  return `${ASSET_BASE}${rawPath}`;
};

function adminRequest<T>(url: string, token: string, init?: RequestInit) {
  return request<T>(url, { ...init, headers: { "x-admin-token": token } });
}
function mediaUrl(path: string) {
  return path.startsWith("/article-media/") ? new URL(API_BASE + path, window.location.origin).href : path;
}

export const api = {
  getArticles: async () => {
    if (STATIC_MODE) {
      return getStaticArticles();
    }
    return (await request<ArticleSummary[]>("/articles")).map((item) => ({ ...item, coverImage: mediaUrl(item.coverImage) }));
  },
  getArticle: async (slug: string) => {
    if (STATIC_MODE) {
      const articles = await getStaticArticles();
      const hit = articles.find((item) => item.slug === slug);
      if (!hit) throw new Error("文章不存在");
      const markdownPath = toStaticUrl(
        hit?.markdownPath || `articles/${encodeURIComponent(slug)}/index.md`,
      );
      const markdown = await readAsset(markdownPath).then((r) => r.text());
      return {
        slug,
        title: hit?.title ?? slug,
        markdown,
        markdownPath,
        basePath: toStaticUrl(`articles/${encodeURIComponent(slug)}/`),
        coverImage: hit?.coverImage ?? "",
      } satisfies ArticleDetail;
    }
    const article = await request<ArticleDetail>(`/articles/${encodeURIComponent(slug)}`);
    return { ...article, basePath: mediaUrl(article.basePath), coverImage: mediaUrl(article.coverImage) };
  },
  getSiteProfile: async () => {
    if (STATIC_MODE) {
      return staticProfile;
    }
    return request<SiteProfile>("/site/profile");
  },
  getSiteStats: async () => {
    if (STATIC_MODE) {
      return { totalVisits: readStaticVisits() };
    }
    return request<SiteStats>("/stats");
  },
  addVisit: async () => {
    if (STATIC_MODE) {
      const next = readStaticVisits() + 1;
      writeStaticVisits(next);
      return { totalVisits: next };
    }
    return request<SiteStats>("/stats/visit", { method: "POST" });
  },
  getMapPoints: async () => {
    if (STATIC_MODE) {
      return loadLegacyPoints();
    }
    return request<FeatureCollection>("/map/points");
  },
  getMapConfig: async () => {
    if (STATIC_MODE) {
      return {
        baidu: { enabled: false, ak: "" },
        providers: [{ id: "osm", label: "OpenStreetMap" }],
      } satisfies MapConfig;
    }
    return request<MapConfig>("/map/config");
  },
  getBaiduHealth: async () => {
    if (STATIC_MODE) {
      return {
        ok: true,
        checks: [
          {
            key: "static-mode",
            pass: true,
            message: "静态展示模式：未启用后端地图服务",
          },
        ],
      } satisfies BaiduHealth;
    }
    return request<BaiduHealth>("/map/baidu-health");
  },
  getTaxonTree: async () => {
    if (STATIC_MODE) {
      return buildTaxonTree(await loadCatalog());
    }
    return request<TaxonNode[]>("/taxon/tree");
  },
  getPlants: async (keyword = "") => {
    if (STATIC_MODE) {
      const plants = await loadCatalog();
      const kw = keyword.trim().toLowerCase();
      if (!kw) {
        return plants;
      }
      return plants.filter(
        (item) =>
          item.chinese_name.toLowerCase().includes(kw) ||
          item.scientific_name.toLowerCase().includes(kw) ||
          item.family.toLowerCase().includes(kw) ||
          item.category.toLowerCase().includes(kw),
      );
    }
    return request<PlantInfo[]>(
      `/plants?keyword=${encodeURIComponent(keyword)}`,
    );
  },
  getPlant: async (name: string) => {
    if (STATIC_MODE) {
      const plants = await loadCatalog();
      const hit = plants.find((item) => item.chinese_name === name);
      if (!hit) {
        throw new Error("请求失败: 404");
      }
      return {
        ...hit,
        points: (await loadLegacyPoints()).features.filter((f) => f.properties.chinese_name === name),
        related: plants
          .filter(
            (item) =>
              item.category === hit.category && item.chinese_name !== name,
          )
          .slice(0, 6)
          .map((item) => ({
            chinese_name: item.chinese_name,
            scientific_name: item.scientific_name,
          })),
      };
    }
    return request<PlantInfo>(`/plants/${encodeURIComponent(name)}`);
  },
  getTimeline: async () => {
    if (STATIC_MODE) {
      return staticTimeline;
    }
    return request<TimelineItem[]>("/timeline");
  },
  getBbsSettings: async () => {
    if (STATIC_MODE) {
      return { pageSize: 10, requireAudit: false, sanitizeHtml: true };
    }
    return request<BbsSettings>("/bbs/settings");
  },
  getBbsPosts: async () => {
    if (STATIC_MODE) {
      return [];
    }
    return request<PublicPost[]>("/bbs/posts");
  },
  adminLogin: (payload: { username: string; password: string }) =>
    request<{ token: string }>("/admin/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  createPost: (payload: {
    author: string;
    email: string;
    face?: number;
    title: string;
    content: string;
  }) =>
    request<PublicPost>("/bbs/posts", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  createReply: (postId: number, payload: { author: string; content: string }) =>
    request(`/bbs/posts/${postId}/replies`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  adminLogout: (token: string) => adminRequest("/admin/logout", token, { method: "POST" }),
  getAdminSummary: (token: string) =>
    adminRequest<AdminSummary>(`/admin/summary`, token),
  getAdminPosts: (token: string) =>
    adminRequest<BbsPost[]>(`/admin/bbs/posts`, token),
  updateAdminPost: (
    token: string,
    postId: number,
    action: "hide" | "show" | "delete" | "approve" | "reject",
  ) =>
    adminRequest(`/admin/bbs/posts/${postId}`, token, {
      method: "PATCH",
      body: JSON.stringify({ action }),
    }),
  updateAdminBbsSettings: (token: string, payload: BbsSettings) =>
    adminRequest(`/admin/bbs/settings`, token, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  updateSiteProfile: (token: string, payload: SiteProfile) =>
    adminRequest(`/admin/site/profile`, token, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  importWechatArticle: (token: string, url: string) =>
    adminRequest<ArticleSummary>(
      `/admin/articles/import`, token,
      {
        method: "POST",
        body: JSON.stringify({ url }),
      },
    ),
};
