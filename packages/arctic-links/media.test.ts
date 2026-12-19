import { expect, test } from "bun:test";
import {
  firstSrcURL,
  formatPublishedDate,
  fxTwitterEndpoint,
  isBodyAvatarOrChromeImage,
  isProfileImageURL,
  normalizePublishedDate,
  readFxTwitterPreview,
  readPreview,
  sameImageURL,
} from "./index";
import { repairArticleURL } from "./templates";

test("normalizes and formats published dates without timezone drift", () => {
  const now = new Date(2026, 11, 19); // 19 Dec 2026 local
  expect(normalizePublishedDate("2026-12-17T15:03:37.000Z", now)).toBe(
    "2026-12-17",
  );
  expect(normalizePublishedDate("2026-12-17", now)).toBe("2026-12-17");
  expect(normalizePublishedDate("Dec 17, 2026", now)).toBe("2026-12-17");
  expect(normalizePublishedDate("17 December 2024", now)).toBe("2024-12-17");
  expect(normalizePublishedDate("Thu Dec 17 15:03:37 +0000 2026", now)).toBe(
    "2026-12-17",
  );
  expect(normalizePublishedDate("not a date", now)).toBeUndefined();
  expect(normalizePublishedDate("1850-01-01", now)).toBeUndefined();
  expect(normalizePublishedDate("2099-01-01", now)).toBeUndefined();

  expect(formatPublishedDate("2026-12-17", "en-GB", now)).toBe("17 December");
  expect(formatPublishedDate("2024-03-05", "en-GB", now)).toBe("5 March 2024");
});

test("identifies profile pictures and broken covers without false positives", () => {
  expect(
    isProfileImageURL(
      "https://pbs.twimg.com/profile_images/1284159487453081601/P0IRO1B9_400x400.jpg",
    ),
  ).toBe(true);
  expect(
    isProfileImageURL(
      "https://secure.gravatar.com/blavatar/bd4bda4207561b6998f10dec44b570f0?s=200",
    ),
  ).toBe(true);
  expect(
    isProfileImageURL("https://www.gravatar.com/avatar/75219a26?s=400"),
  ).toBe(true);
  expect(isProfileImageURL("https://s0.wp.com/i/blank.jpg?m=1383295312i")).toBe(
    true,
  );
  expect(
    isProfileImageURL(
      "https://substackcdn.com/image/fetch/$s_!2luH!,w_40,c_limit,f_auto/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2F8b6389ea-5a21-4e94-afec-3499b3e30390_1180x1180.jpeg",
    ),
  ).toBe(true);
  expect(
    isProfileImageURL(
      "https://stripe.com/blog/online-migrations?q=80",
      "https://stripe.com/blog/online-migrations",
    ),
  ).toBe(true);
  // Real editorial hero whose slug happens to include "profile" stays allowed.
  expect(
    isProfileImageURL(
      "https://static01.nyt.com/images/2026/05/01/business/00biz-amodei-profile-facebookJumbo.png",
    ),
  ).toBe(false);
  expect(
    isProfileImageURL(
      "https://pbs.twimg.com/media/HZtOz3vaIAA52Lx?format=webp&name=large",
    ),
  ).toBe(false);
});

test("sameImageURL matches CDN variants and avoids generic-stem false positives", () => {
  // X media variants
  expect(
    sameImageURL(
      "https://pbs.twimg.com/media/HZtOz3vaIAA52Lx?format=webp&name=large",
      "https://pbs.twimg.com/media/HZtOz3vaIAA52Lx.jpg",
    ),
  ).toBe(true);
  // NYT facebookJumbo vs mobileMasterAt3x
  expect(
    sameImageURL(
      "https://static01.nyt.com/images/2026/05/30/us/30nat-pope-anthropic-wfkz-facebookJumbo.jpg",
      "https://static01.nyt.com/images/2026/05/30/us/30nat-pope-anthropic-wfkz-mobileMasterAt3x.jpg",
    ),
  ).toBe(true);
  // The Guardian SHA-1 media ID
  expect(
    sameImageURL(
      "https://i.guim.co.uk/img/media/291cc6ecd5e65b702c8158243baa0233602cba73/501_0_6827_5464/master/6827.jpg?width=1200",
      "https://i.guim.co.uk/img/media/291cc6ecd5e65b702c8158243baa0233602cba73/0_0_8192_5464/master/8192.jpg?width=620",
    ),
  ).toBe(true);
  // Bloomberg asset ID
  expect(
    sameImageURL(
      "https://assets.bwbx.io/images/users/iqjWHBFdfxIU/i25fxzGBSrTc/v2/1200x931.jpg",
      "https://assets.bwbx.io/images/users/iqjWHBFdfxIU/i25fxzGBSrTc/v2/-1x-1.webp",
    ),
  ).toBe(true);
  // Cloudflare /_image?href=
  expect(
    sameImageURL(
      "https://blog.cloudflare.com/_image?href=https%3A%2F%2Fcf-assets.www.cloudflare.com%2Fslt3lc6tev37%2Fabc12345%2Fdiagram.png&w=1200",
      "https://cf-assets.www.cloudflare.com/slt3lc6tev37/abc12345/diagram.png",
    ),
  ).toBe(true);
  // Condé Nast 24-hex photo ID
  expect(
    sameImageURL(
      "https://media.newyorker.com/photos/6082df3ca9a1e45e0bae1924/16:9/w_1280,c_limit/Chayka.jpg",
      "https://media.newyorker.com/photos/6082df3ca9a1e45e0bae1924/4:3/w_2560,c_limit/different-name.jpg",
    ),
  ).toBe(true);
  // Atlantic Thumbor: same media path matches, DIFFERENT media paths sharing /original.jpg do NOT match!
  expect(
    sameImageURL(
      "https://cdn.theatlantic.com/thumbor/AAA/1200x625/media/img/mt/2026/10/AiWars/original.png",
      "https://cdn.theatlantic.com/thumbor/BBB/80x80/media/img/mt/2026/10/AiWars/original.jpg",
    ),
  ).toBe(true);
  expect(
    sameImageURL(
      "https://cdn.theatlantic.com/thumbor/AAA/1200x625/media/img/mt/2026/10/AiWars/original.png",
      "https://cdn.theatlantic.com/thumbor/BBB/500x500/media/img/book_reviews/41y1KhHCl3L/original.jpg",
    ),
  ).toBe(false);
  // Hugo _hu_ fingerprint
  expect(
    sameImageURL(
      "https://david.alvarezrosa.com/images/ringbuffer.jpg",
      "https://david.alvarezrosa.com/images/ringbuffer_hu_813f07a14a448101.webp",
    ),
  ).toBe(true);
});

test("FxTwitter endpoint and preview extraction work cleanly without using profile avatars", () => {
  expect(
    fxTwitterEndpoint(
      "https://x.com/aleximm/status/2133578869735395407?a=c_ZWAvU1TDbIvuf8YlQ&s=46",
    ),
  ).toBe("https://api.fxtwitter.com/aleximm/status/2133578869735395407");
  expect(fxTwitterEndpoint("https://x.com/i/article/12345")).toBeUndefined();
  expect(fxTwitterEndpoint("https://x.com/aleximm")).toBeUndefined();

  const articlePreview = readFxTwitterPreview(
    {
      code: 200,
      tweet: {
        text: "https://x.com/i/article/2133383059387060224",
        author: {
          name: "Alex Immerman",
          screen_name: "aleximm",
          avatar_url:
            "https://pbs.twimg.com/profile_images/1976649183420620800/goua7v07_200x200.jpg",
        },
        article: {
          title: "Stripe & the APIs of the Future",
          preview_text: "The secret to being a Silicon Valley founder.",
          cover_media: {
            media_info: {
              original_img_url: "https://pbs.twimg.com/media/HZtOz3vaIAA52Lx.jpg",
            },
          },
        },
      },
    },
    "https://x.com/aleximm/status/2133578869735395407",
  );
  expect(articlePreview).toEqual({
    title: "Stripe & the APIs of the Future",
    subtitle: "The secret to being a Silicon Valley founder.",
    imageURL: "https://pbs.twimg.com/media/HZtOz3vaIAA52Lx.jpg",
    faviconURL: "https://x.com/favicon.ico",
  });

  // Plain tweet without photos has no imageURL (never falls back to avatar_url).
  const textOnlyTweet = readFxTwitterPreview(
    {
      code: 200,
      tweet: {
        text: "A thought about systems design.",
        author: {
          name: "Ada",
          screen_name: "ada",
          avatar_url:
            "https://pbs.twimg.com/profile_images/1/pic_400x400.jpg",
        },
      },
    },
    "https://x.com/ada/status/123",
  );
  expect(textOnlyTweet?.imageURL).toBeUndefined();
  expect(textOnlyTweet?.title).toBe("Ada (@ada) on X");

  // X JS shell (<title>X</title>) yields no title in readPreview.
  expect(
    readPreview(
      "<!doctype html><html><head><title>X</title></head><body></body></html>",
      "https://x.com/eladgil/status/2133665154470683001",
    ).title,
  ).toBeUndefined();
});

test("repairs double-host, Unwall, and srcset-polluted URLs", () => {
  expect(
    repairArticleURL(
      "https://www.nytimes.com/www.nytimes.com/2026/05/story.html",
      "https://www.nytimes.com/2026/05/other.html",
    ),
  ).toBe("https://www.nytimes.com/2026/05/story.html");
  expect(
    repairArticleURL(
      "https://api.unwall.app/asset?url=https%3A%2F%2Fcdn.ft.com%2Fimg.jpg",
      "https://www.ft.com/content/123",
    ),
  ).toBe("https://cdn.ft.com/img.jpg");
  expect(
    repairArticleURL(
      "https://unwall.app/www.ft.com/content/123",
      "https://www.ft.com/content/456",
    ),
  ).toBe("https://www.ft.com/content/123");
  expect(
    firstSrcURL(
      "https://a.example/1.jpg?w=600,%20https://a.example/1.jpg?w=1200",
    ),
  ).toBe("https://a.example/1.jpg?w=600");
});

test("isBodyAvatarOrChromeImage detects avatars without rejecting editorial photos", () => {
  expect(
    isBodyAvatarOrChromeImage({
      src: "https://media.beehiiv.com/cdn-cgi/image/format=auto,width=128,height=128,fit=crop,onerror=redirect/static_assets/gradient_avatar_4.png",
      alt: "Jack Moore",
    }),
  ).toBe(true);
  expect(
    isBodyAvatarOrChromeImage({
      src: "https://example.com/photo.jpg",
      alt: "X avatar for @tanayj",
      width: 40,
      height: 40,
    }),
  ).toBe(true);
  expect(
    isBodyAvatarOrChromeImage({
      src: "https://zonderlabs.com/claude-tzu-portrait.webp",
      alt: "Claude Tzu",
      width: 634,
      height: 717,
    }),
  ).toBe(false);
  // Editorial images lacking width/height attributes must not be deleted on generic alt/path hints.
  expect(
    isBodyAvatarOrChromeImage({
      src: "https://example.com/images/team/offsite-2026.jpg",
      alt: "Photo of a glacier calving",
    }),
  ).toBe(false);
});
