import { describe, expect, it } from 'vitest';
import type { TimeAsset } from './contract';
import { timeAssetPlace } from './timeAssets';

const asset = (link: string): TimeAsset => ({ name: link.slice(link.lastIndexOf('/') + 1), kind: 'image', link });

describe('the place of a file of a calendar entry', () => {
  it('names the day, the path beside the day file and what opens it', () => {
    expect(timeAssetPlace('pub/2026-11-24#2', asset('pub/TIME/assets/abc123/images/my shot.PNG'))).toEqual({
      owner: 'pub/2026-11-24',
      file: 'assets/abc123/images/my shot.PNG',
      opens: 'image',
    });
    expect(timeAssetPlace('pub/STUDY/2026-11-24#1', asset('pub/STUDY/assets/abc123/videos/walk.mp4'))).toEqual({
      owner: 'pub/STUDY/2026-11-24',
      file: 'assets/abc123/videos/walk.mp4',
      opens: 'recording',
    });
    // an area of that name is not the folder
    expect(timeAssetPlace('assets/2026-11-24#1', asset('assets/TIME/assets/abc123/images/a.png'))?.file).toBe('assets/abc123/images/a.png');
  });

  it('has none for a file the page cannot open', () => {
    for (const link of ['pub/TIME/assets/abc123/images/a.pdf', 'pub/TIME/assets/abc123/transcripts/a.vtt', 'pub/TIME/assets/abc123/boards/a.ink.json', 'a.png', '']) {
      expect(timeAssetPlace('pub/2026-11-24#1', asset(link)), link).toBeNull();
    }
  });
});
