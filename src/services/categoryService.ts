import { supabase } from '@/lib/supabase';
import type { Category, TransactionType } from '@/types/database';

export async function listCategories(type?: TransactionType, includeInactive = false): Promise<Category[]> {
  let query = supabase
    .from('categories')
    .select('*')
    .order('name', { ascending: true });

  if (type) {
    query = query.eq('category_type', type);
  }
  if (!includeInactive) {
    query = query.eq('is_active', true);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as Category[];
}

export async function createCategory(name: string, categoryType: TransactionType): Promise<Category> {
  const { data, error } = await supabase
    .from('categories')
    .insert({
      name: name.trim(),
      category_type: categoryType,
      is_active: true,
    })
    .select('*')
    .single();

  if (error) throw new Error(error.message);
  return data as Category;
}

export async function toggleCategoryStatus(id: string, isActive: boolean): Promise<Category> {
  const { data, error } = await supabase
    .from('categories')
    .update({ is_active: isActive })
    .eq('id', id)
    .select('*')
    .single();

  if (error) throw new Error(error.message);
  return data as Category;
}

export async function renameCategory(id: string, name: string): Promise<Category> {
  const { data, error } = await supabase
    .from('categories')
    .update({ name: name.trim() })
    .eq('id', id)
    .select('*')
    .single();

  if (error) throw new Error(error.message);
  return data as Category;
}
