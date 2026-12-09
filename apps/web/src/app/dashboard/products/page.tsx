import { asc, eq } from "drizzle-orm";
import { Package, Trash2 } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { getDb } from "@/db";
import { products } from "@/db/schema";
import { requireAccount } from "@/lib/auth";
import { deleteProduct, toggleProductStock } from "../actions";
import { ProductForm } from "./product-form";

export default async function ProductsPage() {
  const { business } = await requireAccount();
  const list = await getDb().select().from(products).where(eq(products.businessId, business.id)).orderBy(asc(products.name));

  return (
    <>
      <PageHeader
        title="Products & prices"
        description="JARVIS only quotes prices from this list. If something isn't here, it tells the customer it will confirm and alerts you."
      />
      <div className="grid gap-6 lg:grid-cols-5">
        <Card title="Add a product" className="h-fit lg:col-span-2">
          <ProductForm />
        </Card>
        <div className="lg:col-span-3">
          {list.length === 0 ? (
            <EmptyState icon={<Package className="size-5" />} title="No products yet" text="Add your best sellers with prices so JARVIS can answer price questions." />
          ) : (
            <div className="overflow-hidden rounded-xl border border-line bg-white">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Product</th>
                    <th className="px-4 py-2.5 font-medium">Price</th>
                    <th className="px-4 py-2.5 font-medium">Stock</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {list.map((p) => (
                    <tr key={p.id} className="group">
                      <td className="px-4 py-3">
                        <p className="font-medium text-gray-900">{p.name}</p>
                        {p.description && <p className="text-xs text-muted">{p.description}</p>}
                      </td>
                      <td className="px-4 py-3 tabular-nums">{p.price || <span className="text-muted">—</span>}</td>
                      <td className="px-4 py-3">
                        <form action={toggleProductStock.bind(null, p.id, !p.inStock)}>
                          <button title="Toggle stock">
                            {p.inStock ? <Badge tone="green">In stock</Badge> : <Badge tone="red">Out of stock</Badge>}
                          </button>
                        </form>
                      </td>
                      <td className="px-2">
                        <form action={deleteProduct.bind(null, p.id)}>
                          <button className="rounded-md p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:bg-red-50 hover:text-red-600" title="Delete">
                            <Trash2 className="size-4" />
                          </button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
