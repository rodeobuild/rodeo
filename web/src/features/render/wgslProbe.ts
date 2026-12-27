// Whether this WebGPU device compiles the path tracer's shaders, asked before a path tracer is built, so a device that
// cannot takes Realistic at once and not after a black picture. The probe is the kind of shader the kernels are: a
// pointer to a storage buffer of atomics, indexed through its dereference (wgslPointers.ts writes the kernels so).

const PROBE = `@group(0) @binding(0) var<storage, read_write> queue: array<atomic<u32>>;
@compute @workgroup_size(1)
fn main() {
  let p = &queue;
  let slot = atomicAdd(&(*p)[1], 1u);
  atomicStore(&(*p)[0], slot);
}
`;

/** Resolves when a shader of the kernels' kind compiles on this device; rejects with the compiler's first error. */
export async function probeShaders(device: GPUDevice): Promise<void> {
  const module = device.createShaderModule({ code: PROBE });
  const info = await module.getCompilationInfo();
  const error = info.messages.find((m) => m.type === "error");
  if (error) throw new Error(`WebGPU cannot compile the path tracer's shaders here: ${error.message}`);
}
