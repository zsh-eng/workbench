export const clip = new URL("../../tests/fixtures/media/sample.webm", import.meta.url);

export async function checkClip(page, video, check, app, outsidePath) {
  await video.first().waitFor({ timeout: 5500 });
  await video.first().scrollIntoViewIfNeeded();
  const result = await video.first().evaluate(async (v) => {
    v.muted = true;
    await Promise.race([
      v.play(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("playback timeout")), 4000)),
    ]);
    v.pause();
    v.currentTime = 0.8;
    await new Promise((resolve) => {
      v.onseeked = resolve;
      setTimeout(resolve, 1500);
    });
    return {
      width: v.videoWidth,
      seek: v.currentTime,
      ready: v.readyState,
      src: v.src.startsWith("blob:") ? "" : v.src,
    };
  });
  check(
    app + " clip plays and seeks",
    result.width === 320 && result.seek >= 0.7 && result.ready >= 2,
  );
  if (result.src) {
    const status = await page.evaluate(
      async ([src, other]) => {
        const partial = await fetch(src, { headers: { Range: "bytes=5-18" } });
        const url = new URL(src);
        url.searchParams.set("path", other);
        const outside = await fetch(url);
        return [partial.status, (await partial.arrayBuffer()).byteLength, outside.ok];
      },
      [result.src, outsidePath],
    );
    check(
      app + " serves byte ranges and refuses outside files",
      status[0] === 206 && status[1] === 14 && !status[2],
    );
  }
}
