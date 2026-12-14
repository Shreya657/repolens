import { pipeline, FeatureExtractionPipeline } from "@huggingface/transformers";

let extractorPromise: Promise<FeatureExtractionPipeline> | null = null;

function getExtractor(): Promise<FeatureExtractionPipeline> {
  if (!extractorPromise) {
    extractorPromise = pipeline(
      "feature-extraction",
      "Xenova/bge-small-en-v1.5",
      { dtype: "fp32" }
    );
  }
  return extractorPromise;
}

export async function embedText(text: string): Promise<number[]> {
  const extractor = await getExtractor();
  const output = await extractor(text.slice(0, 2000), {
    pooling: "mean",
    normalize: true,
  });
  return Array.from(output.data as Float32Array);
}

export async function embedBatch(
  texts: string[],
  batchSize = 32
): Promise<number[][]> {
  const extractor = await getExtractor();
  const results: number[][] = [];

  for (let i = 0; i < texts.length; i += batchSize) {
    const slice = texts.slice(i, i + batchSize).map((t) => t.slice(0, 2000));
    const output = await extractor(slice, {
      pooling: "mean",
      normalize: true,
    });
    const raw = output.data as Float32Array;
    const dim = 384;

    for (let row = 0; row < slice.length; row++) {
      results.push(Array.from(raw.slice(row * dim, (row + 1) * dim)));
    }
  }

  return results;
}

export function toPgVector(vec: number[]): string {
  return `[${vec.join(",")}]`;
}