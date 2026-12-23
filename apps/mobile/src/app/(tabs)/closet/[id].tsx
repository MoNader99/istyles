import { useLocalSearchParams } from 'expo-router';
import { ItemDetailView } from '../../../features/ItemDetail';

export default function ItemDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ItemDetailView id={id} />;
}
