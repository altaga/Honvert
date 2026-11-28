package expo.modules.honvertengine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class StickerEncoderTest {
  @Test
  fun plansAt15FpsDropFramesThenShrinkTheArt() {
    val plans = StickerEncoder.plans(67)
    assertEquals(StickerEncoder.Plan(1, 1f), plans.first())
    assertEquals(StickerEncoder.Plan(2, 1f), plans[1])
    assertEquals(listOf(0.8f, 0.64f, 0.5f), plans.subList(2, 5).map { it.scale })
    assertEquals(StickerEncoder.Plan(3, 0.5f), plans[5])
    assertEquals(StickerEncoder.Plan(3, 0.25f), plans.last())
    // No plan shows a frame longer than 250 ms.
    plans.forEach { assert(it.stride * 67 <= 250) }
  }

  @Test
  fun plansAtLowFrameRatesKeepEveryFrame() {
    val plans = StickerEncoder.plans(200)
    plans.forEach { assertEquals(1, it.stride) }
    assertEquals(listOf(1f, 0.8f, 0.64f, 0.5f, 0.4f, 0.32f, 0.25f), plans.map { it.scale })
  }

  @Test
  fun bestFitFindsTheHighestQualityThatFits() {
    val qualities = listOf(80, 70, 60, 50, 40, 30, 20, 10)
    val tried = mutableListOf<Int>()
    val best = StickerEncoder.bestFit(qualities) { q -> tried += q; if (q <= 40) q else null }
    assertEquals(40, best)
    assertEquals(10, tried.first())
    assert(tried.size <= 4)
    assertEquals(80, StickerEncoder.bestFit(qualities) { it })
  }

  @Test
  fun bestFitGivesUpAfterOneTryWhenNothingFits() {
    val tried = mutableListOf<Int>()
    assertNull(StickerEncoder.bestFit(listOf(80, 10)) { q -> tried += q; null })
    assertEquals(listOf(10), tried)
  }

  @Test
  fun keptFramesNeverMakeTheStickerLonger() {
    // 123 frames of 66 ms, every second one kept: 62 frames, the last shown once.
    val kept = StickerEncoder.keptFrames(123, 2, 66)
    assertEquals(62, kept.size)
    assertEquals(123 * 66, kept.sumOf { it.second })
    assertEquals(122 to 66, kept.last())
    assertEquals(150 * 66, StickerEncoder.keptFrames(150, 3, 66).sumOf { it.second })
  }
}
