import { screen, waitFor, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi, it, expect, describe } from "vitest";
import {
  downloadedName,
  enableVerboseNames,
  engineRun,
  renderApp,
  showCommandLine,
  stubEngine,
} from "@src/test/renderApp";
import {
  file,
  imageFile,
  stubCanvas,
  stubImageDecoder,
  stubMediaLoading,
  stubProperties,
} from "@src/test/media";
import { InputError } from "@videotools/core/errors";
import { MARK, MARK_TUNING } from "@videotools/core/tools/mark-config";
import { runEngine } from "@src/engine";
import type { EngineRequest } from "@src/engine/worker";
import { SCRUB_FRAMES } from "./useMarkPreview";

type User = ReturnType<typeof userEvent.setup>;
const markButton = () => screen.getByRole("button", { name: /^mark$/i });
const pickSource = (user: User, picked: File) =>
  user.upload(screen.getByLabelText(/choose video/i), picked);
const pickLogo = (user: User, picked = file("logo.png", "image/png")) =>
  user.upload(screen.getByLabelText(/choose watermark/i), picked);

type Preview = Extract<EngineRequest, { preview: unknown }>;
// A render per frame asked for.
const rendered = (request: EngineRequest) =>
  (request as Preview).preview.frames.map(
    () => new File(["jpg"], "preview.jpg", { type: "image/jpeg" }),
  );
const stubPreview = () =>
  vi
    .mocked(runEngine)
    .mockReset()
    .mockImplementation(async (request) => rendered(request));
const previewed = (nth = 0) => (vi.mocked(runEngine).mock.calls[nth][0] as Preview).preview;

// 1280×720, and `duration` long (jsdom's has none: one frame is grabbed).
const stubVideo = (duration?: number) => {
  stubMediaLoading("decodes");
  stubProperties(HTMLVideoElement.prototype, {
    videoWidth: { get: () => 1280 },
    videoHeight: { get: () => 720 },
    ...(duration && {
      duration: { get: () => duration },
      currentTime: { get: () => 0, set: () => {} },
    }),
  });
  stubCanvas();
};

describe("Mark", () => {
  it("waits for a video and a PNG or SVG watermark on the mark tool, then offers a style", async () => {
    const user = userEvent.setup();
    await renderApp("/mark");

    await pickSource(user, file("clip.mp4", "video/mp4"));
    expect(markButton()).toHaveAttribute("aria-disabled", "true");
    await user.hover(markButton());
    await waitFor(() => expect(markButton()).toHaveAttribute("data-popup-open"));
    await user.unhover(markButton());

    // Outside the picker's accept list
    await pickLogo(user, file("logo.gif", "image/gif"));
    expect(markButton()).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByText("logo.gif")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /glass/i })).not.toBeInTheDocument();

    await pickLogo(user, file("logo.svg", "image/svg+xml"));
    expect(markButton()).toHaveAttribute("aria-disabled", "false");
    expect(screen.getByText("logo.svg")).toBeInTheDocument();

    await pickLogo(user);
    expect(markButton()).toHaveAttribute("aria-disabled", "false");
    expect(screen.getByText("logo.png")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /glass/i })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /plain/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /blur/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /deboss/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /metal/i })).toBeInTheDocument();
  });

  it("takes a photo as the mark source and previews it off its decoded frame", async () => {
    const user = userEvent.setup();
    // The frame reports its EXIF-rotated size: a phone's upright shot
    stubImageDecoder(1, 0, [1080, 1920]);
    const drawImage = stubCanvas();
    const renderMock = stubPreview();

    await renderApp("/mark");
    await pickSource(user, imageFile("photo.jpg", "image/jpeg"));
    expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await pickLogo(user);
    expect(markButton()).toHaveAttribute("aria-disabled", "false");

    await waitFor(() =>
      expect(screen.getByAltText(/watermarked frame/i)).toHaveAttribute("src", "blob:mock"),
    );
    expect(screen.getByLabelText(/watermark preview/i)).toHaveStyle({
      aspectRatio: "1080 / 1920",
    });
    expect(renderMock).toHaveBeenCalledTimes(1);
    expect(previewed().frames[0].image).toHaveProperty("type", "image/jpeg");
    expect(drawImage).toHaveBeenCalledWith(
      expect.objectContaining({ frameIndex: 0 }),
      0,
      0,
      1080,
      1920,
    );
    expect(screen.getByRole("slider", { hidden: true })).toBeInTheDocument();
  });

  it("asks no quality of a PNG, which comes back lossless, and sends it like any source", async () => {
    const user = userEvent.setup();
    const shot = file("shot.png", "image/png");
    stubEngine("shot_marked.png");

    await renderApp("/mark");
    expect(screen.getByRole("slider", { hidden: true })).toBeInTheDocument();
    await pickSource(user, shot);
    expect(screen.queryByRole("slider", { hidden: true })).not.toBeInTheDocument();

    await pickLogo(user);
    await user.click(markButton());
    const { tool, files } = await engineRun();
    expect(tool).toBe("mark");
    expect(files[0]).toBe(shot);
  });

  it("offers no shuffle for a still", async () => {
    const user = userEvent.setup();
    await renderApp("/mark");
    await pickSource(user, file("shot.png", "image/png"));
    await pickLogo(user);
    expect(screen.queryByRole("switch", { name: /shuffle/i })).not.toBeInTheDocument();
  });

  it("previews the first frame through the engine once both are picked, and again when the style changes", async () => {
    const user = userEvent.setup();
    stubVideo();
    const renderMock = stubPreview();

    await renderApp("/mark");
    await pickSource(user, file("clip.mp4", "video/mp4"));
    expect(screen.queryByLabelText(/watermark preview/i)).not.toBeInTheDocument();

    await pickLogo(user);
    const preview = screen.getByLabelText(/watermark preview/i);
    expect(screen.getByLabelText(/first frame/i).tagName).toBe("CANVAS");

    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(1));
    const body = previewed();
    expect(body).toMatchObject({ style: "glass", size: "medium" });
    expect(body.frames).toEqual([{ image: expect.any(Blob), position: "bottom-right" }]);
    expect(body.frames[0].image).toHaveProperty("type", "image/jpeg");
    expect(body.logo).toHaveProperty("name", "logo.png");
    await waitFor(() =>
      expect(within(preview).getByAltText(/watermarked frame/i)).toHaveAttribute(
        "src",
        "blob:mock",
      ),
    );

    await user.click(screen.getByRole("button", { name: /blur/i }));
    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(2));
    expect(previewed(1)).toMatchObject({
      style: "blur",
      size: "medium",
    });

    await user.click(screen.getByRole("button", { name: /small/i }));
    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(3));
    expect(previewed(2)).toMatchObject({
      style: "blur",
      size: "small",
    });
  });

  it("previews the displacement map, the clear glass or the rim from debug mode, one at a time, and the mark again once debug mode is left", async () => {
    const user = userEvent.setup();
    stubVideo();
    const renderMock = stubPreview();
    const view = (nth: number) => previewed(nth).view;

    await renderApp("/mark");
    await pickSource(user, file("clip.mp4", "video/mp4"));
    await pickLogo(user);
    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(1));
    expect(view(0)).toBe("render");

    // Shift+D, off the file input where it would type a capital D
    await user.click(document.body);
    await user.keyboard("{Shift>}D{/Shift}");
    const displacement = await screen.findByRole("switch", {
      name: /depth map/i,
    });
    await user.click(displacement);
    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(2));
    expect(view(1)).toBe("displacement");

    const clear = screen.getByRole("switch", { name: /pure glass/i });
    await user.click(clear);
    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(3));
    expect(view(2)).toBe("clear");
    expect(clear).toBeChecked();
    expect(displacement).not.toBeChecked();

    const rim = screen.getByRole("switch", { name: /rim only/i });
    await user.click(rim);
    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(4));
    expect(view(3)).toBe("rim");
    expect(rim).toBeChecked();
    expect(clear).not.toBeChecked();

    // Off a look not rendered yet, so leaving asks the engine
    await user.click(screen.getByRole("button", { name: /blur/i }));
    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(5));
    await user.keyboard("{Shift>}D{/Shift}");
    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(6));
    expect(view(5)).toBe("render");
  });

  it("previews with the tuning turned from debug mode, and the tuned one once debug mode is left", async () => {
    const user = userEvent.setup();
    stubVideo();
    const renderMock = stubPreview();
    const tuning = (nth: number) => previewed(nth).tuning;

    await renderApp("/mark");
    await pickSource(user, file("clip.mp4", "video/mp4"));
    await pickLogo(user);
    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(1));
    const tuned = Object.fromEntries(
      Object.keys(MARK_TUNING).map((key) => [key, MARK[key as keyof typeof MARK_TUNING]]),
    );
    expect(tuning(0)).toEqual(tuned);

    await user.click(document.body);
    await user.keyboard("{Shift>}D{/Shift}");
    const knob = await screen.findByRole("slider", { name: /core gain/i });
    knob.focus();
    await user.keyboard("{ArrowUp}");
    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(2));
    expect(tuning(1)).toEqual({ ...tuned, coreGain: MARK.coreGain + 1 });

    // Off a look not rendered yet, so leaving asks the engine
    await user.click(screen.getByRole("button", { name: /blur/i }));
    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(3));
    await user.click(document.body);
    await user.keyboard("{Shift>}D{/Shift}");
    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(4));
    expect(tuning(3)).toEqual(tuned);
  });

  it("shows no preview, says why, and asks the engine for nothing, when the browser can't decode the source", async () => {
    const user = userEvent.setup();
    stubMediaLoading("fails");
    const renderMock = stubPreview();

    await renderApp("/mark");
    await pickSource(user, file("clip.mp4", "video/mp4"));
    await pickLogo(user);

    expect(await screen.findByRole("status")).toHaveTextContent(/can.t preview this format/i);
    expect(screen.queryByLabelText(/watermark preview/i)).not.toBeInTheDocument();
    expect(renderMock).not.toHaveBeenCalled();
  });

  it("says why the preview turned a watermark down, until another is picked", async () => {
    const user = userEvent.setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubVideo();
    stubPreview().mockRejectedValueOnce(
      new InputError("Watermark must be a PNG or SVG image (got av1)", "invalid-watermark"),
    );

    await renderApp("/mark");
    await pickSource(user, file("clip.mp4", "video/mp4"));
    await pickLogo(user);

    const message = await screen.findByRole("alert");
    expect(message).toHaveTextContent("Unusable watermark");
    expect(message).toHaveTextContent("got av1");

    await pickLogo(user, file("logo.svg", "image/svg+xml"));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("grabs a set of frames and scrubs through their renders as the pointer crosses the preview", async () => {
    const user = userEvent.setup();
    stubVideo(9.996);
    // A URL per render, to tell the slots apart
    let renders = 0;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) =>
      blob instanceof Blob && blob.type === "image/jpeg" ? `blob:render-${renders++}` : "blob:mock",
    );
    const renderMock = stubPreview();

    await renderApp("/mark");
    await pickSource(user, file("clip.mp4", "video/mp4"));
    await pickLogo(user);

    const preview = screen.getByLabelText(/watermark preview/i);
    await waitFor(() => expect(preview.querySelectorAll("img")).toHaveLength(SCRUB_FRAMES));
    const first = within(preview).getByAltText(/watermarked frame/i);

    const strips = preview.parentElement!.lastElementChild!.children;
    expect(strips).toHaveLength(SCRUB_FRAMES);
    fireEvent.pointerEnter(strips[SCRUB_FRAMES - 1]);
    expect(within(preview).getByAltText(/watermarked frame/i)).not.toBe(first);

    fireEvent.pointerEnter(strips[0]);
    expect(within(preview).getByAltText(/watermarked frame/i)).toBe(first);

    // Shuffling, each frame shows the mark where its stay puts it: 9.996s,
    // 10.00 as ffmpeg prints it, at the cadence of 2 is five stays, each
    // somewhere new
    await user.click(screen.getByRole("switch", { name: /shuffle/i }));
    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(2));
    const positions = previewed(1).frames.map((frame) => frame.position);
    expect(positions).toHaveLength(SCRUB_FRAMES);
    expect(positions[0]).toBe("bottom-right");
    expect(new Set(positions).size).toBe(5);
  });

  it("says it is loading until a set of renders has landed, keeps the last set up meanwhile, and renders a look once", async () => {
    const user = userEvent.setup();
    stubVideo(10);
    // A URL of its own per blob, to tell the sets apart
    let urls = 0;
    URL.createObjectURL = vi.fn(() => `blob:url-${urls++}`);
    const answers: Array<() => void> = [];
    const renderMock = stubPreview().mockImplementation(
      (request) => new Promise((resolve) => answers.push(() => resolve(rendered(request)))),
    );
    const answer = () => answers.splice(0).forEach((respond) => respond());
    const sources = (preview: HTMLElement) =>
      [...preview.querySelectorAll("img")].map((img) => img.src);

    await renderApp("/mark");
    await pickSource(user, file("clip.mp4", "video/mp4"));
    await pickLogo(user);

    // Loading from the first logo on
    const preview = screen.getByLabelText(/watermark preview/i);
    expect(preview).toHaveAttribute("aria-busy", "true");
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(sources(preview)).toEqual([]);

    answer();
    await waitFor(() => expect(sources(preview)).toHaveLength(SCRUB_FRAMES));
    expect(preview).toHaveAttribute("aria-busy", "false");
    const firstSet = sources(preview);

    // A change asks for a new set: the last one stays whole until then
    await user.click(screen.getByRole("button", { name: /plain/i }));
    expect(preview).toHaveAttribute("aria-busy", "true");
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(sources(preview)).toEqual(firstSet);
    expect(preview).toHaveAttribute("aria-busy", "true");

    answer();
    await waitFor(() => expect(preview).toHaveAttribute("aria-busy", "false"));
    const secondSet = sources(preview);
    expect(secondSet).toHaveLength(SCRUB_FRAMES);
    expect(secondSet.filter((src) => firstSet.includes(src))).toEqual([]);

    // A look rendered before shows at once
    await user.click(screen.getByRole("button", { name: /glass/i }));
    expect(preview).toHaveAttribute("aria-busy", "false");
    expect(sources(preview)).toHaveLength(SCRUB_FRAMES);
    expect(renderMock).toHaveBeenCalledTimes(2);

    // Even one passed over while it rendered, and asked for again meanwhile
    await user.click(screen.getByRole("button", { name: /blur/i }));
    await waitFor(() => expect(answers).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: /plain/i }));
    await user.click(screen.getByRole("button", { name: /blur/i }));
    answer();
    await waitFor(() => expect(preview).toHaveAttribute("aria-busy", "false"));
    expect(renderMock).toHaveBeenCalledTimes(3);
  });

  it("hands the engine the video and the watermark and requests a blurred, rotating watermark", async () => {
    const user = userEvent.setup();
    const video = file("clip.mp4", "video/mp4");
    const logo = file("logo.png", "image/png");
    stubEngine();

    await renderApp("/mark");
    await pickSource(user, video);
    await pickLogo(user, logo);
    await user.click(screen.getByRole("button", { name: /blur/i }));
    await user.click(screen.getByRole("button", { name: /small/i }));
    await user.click(screen.getByRole("switch", { name: /shuffle/i }));
    await user.click(markButton());

    const { tool, files, options } = await engineRun();
    expect(tool).toBe("mark");
    expect(files.map((file) => [video, logo].indexOf(file))).toEqual([0, 1]);
    expect(options).toEqual({
      style: "blur",
      size: "small",
      position: "bottom-right",
      route: expect.any(Array),
      fortify: false,
      quality: 100,
      tuning: null,
    });
  });

  it("takes a size as a percentage, showing the size picked as its own, and previews, exports and shows the number", async () => {
    const user = userEvent.setup();
    stubVideo();
    stubEngine();

    await renderApp("/mark");
    await showCommandLine(user);
    await pickSource(user, file("clip.mp4", "video/mp4"));
    await pickLogo(user);
    const field = screen.getByRole("textbox", { name: /custom size/i });
    expect(field).toHaveValue("20%");
    await user.click(screen.getByRole("button", { name: /small/i }));
    expect(field).toHaveValue("10%");

    // Focus selects the field's text, so typing replaces it
    await user.click(field);
    await user.keyboard("50");
    expect(screen.getByRole("button", { name: /small/i })).toHaveAttribute("aria-pressed", "false");
    await waitFor(() =>
      expect(previewed(vi.mocked(runEngine).mock.calls.length - 1)).toMatchObject({ size: 50 }),
    );
    expect(
      screen.getByText(
        'npx @videotools/cli MARK "clip.mp4" --logo "logo.png" --position bottom-right --size 50 --style glass --quality 100',
      ),
    ).toBeInTheDocument();

    await user.click(markButton());
    const { options } = await engineRun();
    expect(options).toMatchObject({ size: 50 });
  });

  it("fortifies the preview, the export and the command once switched on", async () => {
    const user = userEvent.setup();
    stubVideo();
    stubEngine();

    await renderApp("/mark");
    await showCommandLine(user);
    await pickSource(user, file("clip.mp4", "video/mp4"));
    await pickLogo(user);
    await waitFor(() => expect(previewed()).toMatchObject({ fortify: false }));
    await user.click(screen.getByRole("switch", { name: /fortify/i }));
    await waitFor(() =>
      expect(previewed(vi.mocked(runEngine).mock.calls.length - 1)).toMatchObject({
        fortify: true,
      }),
    );
    expect(screen.getByText(/--style glass --fortify --quality 100$/)).toBeInTheDocument();

    await user.click(markButton());
    const { options } = await engineRun();
    expect(options).toMatchObject({ fortify: true });
  });

  it("explains Fortify until a click elsewhere", async () => {
    const user = userEvent.setup();
    stubEngine();

    await renderApp("/mark");
    await pickLogo(user);
    await user.click(await screen.findByRole("button", { name: /about fortify/i }));
    expect(await screen.findByText(/AI watermark removers/)).toBeInTheDocument();
    await user.click(document.body);
    await waitFor(() => expect(screen.queryByText(/AI watermark removers/)).toBeNull());
  });

  it("names a verbose download after the watermark too, leaving out an unshuffled route", async () => {
    const user = userEvent.setup();
    stubEngine();

    await renderApp("/mark");
    await enableVerboseNames(user);
    await pickSource(user, file("clip.mp4", "video/mp4"));
    await pickLogo(user);
    await user.click(markButton());

    await engineRun();
    expect(downloadedName()).toBe("clip_logo.png_sGlass_sMedium_pBottomRight_q100.mp4");
  });

  it("shows its settings as the CLI's command, the files to fill in until picked and unshuffled for a still", async () => {
    const user = userEvent.setup();
    await renderApp("/mark");
    await showCommandLine(user);
    expect(
      screen.getByText(
        'npx @videotools/cli MARK "<file|folder|glob>" --logo "<png|svg>" --position bottom-right --size medium --style glass --quality 100',
      ),
    ).toBeInTheDocument();

    await pickLogo(user);
    await user.click(screen.getByRole("button", { name: /large/i }));
    await user.click(screen.getByRole("switch", { name: /shuffle/i }));
    expect(
      screen.getByText(
        'npx @videotools/cli MARK "<file|folder|glob>" --logo "logo.png" --position bottom-right --size large --style glass --shuffle --quality 100',
      ),
    ).toBeInTheDocument();

    await pickSource(user, file("my shot.png", "image/png"));
    expect(
      screen.getByText(
        'npx @videotools/cli MARK "my shot.png" --logo "logo.png" --position bottom-right --size large --style glass --quality 100',
      ),
    ).toBeInTheDocument();
  });
});
