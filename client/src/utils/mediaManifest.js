import { landingMedia } from 'virtual:landing-media';

function findMediaFile(files, stem, prefix) {
  const match = files.find((name) => name.toLowerCase().startsWith(`${stem.toLowerCase()}.`));
  return match ? `${prefix}/${match}` : null;
}

/**
 * Resolves a visual showcase slot from client/public/landing-media.
 * Prefers a custom looping .mp4/.webm video when dropped into landing-media/videos/.
 */
export function resolveMediaSlot({ videoStem, imageStem, fallbackImage }) {
  const videoSrc = videoStem
    ? findMediaFile(landingMedia.videos, videoStem, '/landing-media/videos')
    : null;
  const imageSrc =
    (imageStem ? findMediaFile(landingMedia.images, imageStem, '/landing-media') : null) ||
    fallbackImage;

  return {
    videoSrc,
    imageSrc,
    hasVideo: Boolean(videoSrc),
    assetName: videoSrc ? videoSrc.split('/').pop() : imageSrc?.split('/').pop(),
  };
}
