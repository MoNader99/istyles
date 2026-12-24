import { useLocalSearchParams } from 'expo-router';
import { ItemDetailView } from '../../features/ItemDetail';

/** A piece, opened from anywhere (closet, a look, a try-on); Back returns there. */
export default function ItemDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ItemDetailView id={id} />;
}
