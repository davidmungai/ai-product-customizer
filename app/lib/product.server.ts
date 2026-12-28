/** Minimal structural type for the Admin GraphQL client from the app proxy session. */
export interface AdminGraphql {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  graphql: (query: string, options?: any) => Promise<Response>;
}

export interface ProductSource {
  title: string;
  imageUrl: string;
}

export class ProductSourceError extends Error {
  code: "PRODUCT_NOT_FOUND" | "PRODUCT_NO_IMAGE";
  constructor(code: "PRODUCT_NOT_FOUND" | "PRODUCT_NO_IMAGE", message: string) {
    super(message);
    this.name = "ProductSourceError";
    this.code = code;
  }
}

/**
 * Fetch the product's canonical image (never trust an image URL sent by the
 * shopper's browser: it would let anyone make the AI edit arbitrary images on
 * the merchant's credits).
 */
export async function fetchProductImage(
  admin: AdminGraphql,
  productId: string,
): Promise<ProductSource> {
  const gid = productId.startsWith("gid://") ? productId : `gid://shopify/Product/${productId}`;
  const response = await admin.graphql(
    `#graphql
      query AiCustomizerProductSource($id: ID!) {
        product(id: $id) {
          title
          featuredMedia {
            preview {
              image {
                url(transform: { maxWidth: 1024, maxHeight: 1024 })
              }
            }
          }
        }
      }`,
    { variables: { id: gid } },
  );
  const payload = (await response.json()) as {
    data?: {
      product?: {
        title?: string;
        featuredMedia?: { preview?: { image?: { url?: string } } } | null;
      } | null;
    };
  };
  const product = payload.data?.product;
  if (!product) {
    throw new ProductSourceError("PRODUCT_NOT_FOUND", "Product not found");
  }
  const imageUrl = product.featuredMedia?.preview?.image?.url;
  if (!imageUrl) {
    throw new ProductSourceError("PRODUCT_NO_IMAGE", "Product has no image");
  }
  return { title: product.title || "Product", imageUrl };
}
